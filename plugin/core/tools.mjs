// check, reproduce and apply: commands around a run that do not involve an agent.

import { spawnSync } from 'node:child_process'
import { git, appendJSONL } from './util.mjs'
import { validateSpec, withDefaults, protectedFiles, evaluatorId, protectedPatterns } from './spec.mjs'
import { headCommit, trackedFiles, worktreePaths, checkout, removeWorktrees, verifyProtected, dirtyPaths } from './workspace.mjs'
import { evaluateOnce, runGuards, runShell, compare, checkConstraints } from './measure.mjs'
import { threshold, detectableEffect, toUserScale, lookPlan } from './stats.mjs'
import { calibrationBlocks } from './loop.mjs'
import { readSpecFile, loadRun, readLock, fingerprint, fingerprintDiff, newRunId } from './ledger.mjs'
import { matchesAny } from './util.mjs'

export function loadSpec(root) {
  const { spec, error } = readSpecFile(root)
  if (error) return { errors: [error] }
  const errors = validateSpec(spec)
  return errors.length ? { errors } : { spec: withDefaults(spec), errors: [] }
}

// Static checks that need the repository but run nothing.
export function staticChecks(root, spec) {
  const errors = [], warnings = []
  const head = headCommit(root)
  if (!head) return { errors: ['the repository has no commits'], warnings }
  const tracked = trackedFiles(root, head)
  const prot = protectedPatterns(spec)
  if (!tracked.some(p => matchesAny(p, spec.scope))) errors.push(`no tracked file matches scope ${JSON.stringify(spec.scope)}`)
  const both = tracked.filter(p => matchesAny(p, spec.scope) && matchesAny(p, prot))
  if (both.length) warnings.push(`${both.length} file(s) match both scope and protected; protected wins: ${both.slice(0, 5).join(', ')}`)
  for (const p of spec.protected) if (!tracked.some(t => matchesAny(t, [p]))) warnings.push(`protected pattern "${p}" matches no tracked file`)
  const dirty = dirtyPaths(root)
  if (dirty.length) warnings.push(`${dirty.length} uncommitted change(s) will not be part of the baseline: ${dirty.slice(0, 5).join(', ')}`)
  if (spec.agent.adapter === 'claude') {
    const bin = process.env.PEIRALOOP_CLAUDE_BIN || 'claude'
    const r = spawnSync(bin, ['--version'], { encoding: 'utf8' })
    if (r.status !== 0) errors.push(`\`${bin} --version\` failed; the claude adapter needs Claude Code on PATH`)
    if (process.platform === 'win32') errors.push('the claude adapter needs the Claude Code sandbox, which is not available on native Windows')
  }
  return { errors, warnings, head }
}

async function prepareDir(root, dir, commit, spec, pinned) {
  const d = checkout(root, dir, commit)
  const v = verifyProtected(d, spec, pinned)
  if (!v.ok) return { ok: false, reason: `evaluator files differ from the pinned ones: ${v.diff.join(', ')}` }
  if (spec.evaluator.prepare) {
    const r = await runShell(spec.evaluator.prepare, d, spec, spec.evaluator.prepareTimeoutSec)
    if (!r.ok) return { ok: false, reason: `prepare failed (exit ${r.exit}${r.timedOut ? ', timed out' : ''})`, log: (r.stderr || r.stdout).slice(-3000) }
  }
  return { ok: true, dir: d }
}

// Validate the spec and run the evaluator once on a fresh checkout of HEAD, the way a run will.
export async function check(root, { calibrate = false, log = () => {} } = {}) {
  const { spec, errors } = loadSpec(root)
  if (errors.length) return { ok: false, errors, warnings: [] }
  const st = staticChecks(root, spec)
  if (st.errors.length) return { ok: false, errors: st.errors, warnings: st.warnings }
  const pinned = protectedFiles(root, st.head, spec)
  const out = { ok: false, errors: [], warnings: st.warnings, evaluatorId: evaluatorId(spec, pinned), protectedFiles: pinned.length, head: st.head }
  const id = `check-${newRunId()}`
  const paths = worktreePaths(root, id)
  try {
    log('checking out HEAD into a fresh worktree')
    const a = await prepareDir(root, paths.a, st.head, spec, pinned)
    if (!a.ok) { out.errors.push(a.reason + (a.log ? `\n${a.log}` : '')); return out }
    const guards = await runGuards(spec, a.dir)
    out.guards = guards.map(g => ({ name: g.name, ok: g.ok, wallMs: g.wallMs }))
    const bad = guards.find(g => !g.ok)
    if (bad) { out.errors.push(`guard "${bad.name}" fails on HEAD${bad.log ? `:\n${bad.log}` : ''}`); return out }
    log('running the evaluator')
    const r = await evaluateOnce(spec, a.dir)
    if (!r.ok) {
      out.errors.push(`evaluator ${r.error}: ${r.detail}${r.log ? `\n${r.log}` : ''}`)
      if (r.error !== 'missing_metric' && r.error !== 'parse') out.errors.push('A fresh checkout has no ignored files such as node_modules or build output; set evaluator.prepare to install or build them.')
      return out
    }
    out.metrics = r.metrics
    const cons = checkConstraints(spec, [r])
    out.constraints = cons
    const broken = cons.filter(c => !c.ok)
    if (broken.length) { out.errors.push(`HEAD already violates: ${broken.map(c => `${c.metric} ${c.op} ${c.value} (observed ${c.observed})`).join(', ')}`); return out }
    if (calibrate) {
      log('calibrating: measuring HEAD against itself')
      const b = await prepareDir(root, paths.b, st.head, spec, pinned)
      if (!b.ok) { out.errors.push(b.reason); return out }
      const c = await compare(spec, { a: a.dir, b: b.dir, seed: `${id}:calibration`, fixedBlocks: calibrationBlocks(spec) })
      if (c.status !== 'decided') { out.errors.push(c.reason + (c.log ? `\n${c.log}` : '')); return out }
      const { mode, delta } = threshold(spec.objective.minEffect)
      out.calibration = { blocks: c.blocks.length, aaEffect: c.summary.effect, aaEffectCi: c.summary.effectCi, mode }
      if (spec.evaluator.kind === 'noisy') {
        const plan = lookPlan(spec.sampling)
        const detectable = detectableEffect(c.blocks.map(x => x.diff), { delta, n: plan.looks[plan.looks.length - 1], alphaLook: plan.alphaLook })
        out.calibration.detectableEffect = toUserScale(detectable, mode)
        out.calibration.underpowered = delta > 0 && detectable - delta > delta
        if (out.calibration.underpowered) out.warnings.push('the evaluator is too noisy for this minEffect; a run will refuse to start without --allow-underpowered')
      }
    }
    out.ok = true
    return out
  } finally {
    removeWorktrees(root, id)
  }
}

// Re-measure a recorded candidate against what it was compared with, under the recorded spec.
export async function reproduce(root, runId, target, { log = () => {} } = {}) {
  const lock = readLock(root)
  if (lock?.alive && lock.runId === runId) throw new Error(`run ${runId} is still running`)
  const { run, trials, f } = loadRun(root, runId)
  const spec = run.spec
  let commit, against, label, original
  if (target === 'best') {
    if (!run.best || run.best.trialId === 'baseline') throw new Error('this run has no accepted trial')
    commit = run.best.commit; against = run.baselineCommit; label = `${run.best.trialId} vs baseline`
    original = run.confirmation
  } else {
    const t = trials.find(x => x.trialId === target)
    if (!t) throw new Error(`no trial ${target} in run ${runId}`)
    if (!t.commit) throw new Error(`trial ${target} produced no commit (${t.outcome})`)
    commit = t.commit; against = t.parentCommit; label = `${target} vs ${t.parent}`
    original = { outcome: t.outcome, summary: t.verdict?.summary }
  }
  const id = `repro-${newRunId()}`
  const paths = worktreePaths(root, id)
  const fp = fingerprint(root, run.baselineCommit)
  const envChanges = fingerprintDiff(run.environments[run.environments.length - 1], fp)
  try {
    log(`reproducing ${label}`)
    const a = await prepareDir(root, paths.a, against, spec, run.protectedFiles)
    if (!a.ok) throw new Error(`baseline side: ${a.reason}`)
    const b = await prepareDir(root, paths.b, commit, spec, run.protectedFiles)
    if (!b.ok) throw new Error(`candidate side: ${b.reason}`)
    const guards = await runGuards(spec, b.dir)
    const fixed = target === 'best' && spec.evaluator.kind === 'noisy' ? spec.sampling.confirmBlocks : null
    const c = await compare(spec, { a: a.dir, b: b.dir, seed: `${id}`, fixedBlocks: fixed })
    const decision = c.status === 'decided' ? c.decision : c.status
    const wasAccepted = target === 'best' ? true : original.outcome === 'accepted'
    const result = {
      at: new Date().toISOString(), target, label, commit, against, evaluatorId: run.evaluatorId,
      environment: fp.id, environmentChanges: envChanges,
      guardsOk: guards.every(g => g.ok), decision, summary: c.summary, reason: c.reason,
      original,
      holds: wasAccepted ? decision === 'accept' && guards.every(g => g.ok) : decision !== 'accept',
    }
    appendJSONL(f.reproductions, result)
    return result
  } finally {
    removeWorktrees(root, id)
  }
}

export function apply(root, runId, branch) {
  const { run } = loadRun(root, runId)
  if (!run.best || run.best.trialId === 'baseline') throw new Error('this run has no accepted trial to apply')
  const name = branch || `peiraloop/${runId}`
  if (git(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], root, { allowFail: true })) throw new Error(`branch ${name} already exists`)
  git(['check-ref-format', '--branch', name], root)
  git(['branch', name, run.best.commit], root)
  return { branch: name, commit: run.best.commit, trialId: run.best.trialId, confirmation: run.confirmation?.status ?? null }
}
