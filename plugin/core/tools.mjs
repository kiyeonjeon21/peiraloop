// check, reproduce and apply: commands around a run that do not involve an agent.

import { spawnSync } from 'node:child_process'
import { git, appendJSONL } from './util.mjs'
import { validateSpec, withDefaults, protectedFiles, evaluatorId, protectedPatterns } from './spec.mjs'
import { headCommit, trackedFiles, untrackedFiles, snapshotCommit, worktreePaths, checkout, removeWorktrees, verifyProtected, dirtyPaths } from './workspace.mjs'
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

// Paths and globs named in the commands a run executes, such as "bench/run.js" or "test/*.test.js".
export function commandPaths(spec) {
  const commands = [spec.evaluator.command, spec.evaluator.prepare, ...spec.guards.map(g => g.command)].filter(Boolean)
  const out = new Set()
  for (const c of commands) {
    for (let tok of c.split(/\s+/)) {
      tok = tok.replace(/^['"]|['"]$/g, '').replace(/^\.\//, '')
      if (!tok || tok.startsWith('-') || /[$=:|&;<>(){}]/.test(tok) || tok.startsWith('/') || tok.split('/').includes('..')) continue
      if (tok.includes('/') || /\.[A-Za-z0-9]+$/.test(tok)) out.add(tok)
    }
  }
  return [...out]
}

const list = (xs, n = 5) => `${xs.slice(0, n).join(', ')}${xs.length > n ? `, and ${xs.length - n} more` : ''}`

// Static checks that need the repository but run nothing.
// With includeUncommitted, the checks and the measurement use a snapshot of the working tree
// instead of HEAD, so a spec and evaluator can be validated before they are committed.
export function staticChecks(root, spec, { includeUncommitted = false } = {}) {
  const errors = [], warnings = []
  const snapshot = includeUncommitted ? snapshotCommit(root) : null
  const head = snapshot ? snapshot.commit : headCommit(root)
  if (!head) return { errors: ['the repository has no commits; commit the code to optimize first, or check the working tree with --include-uncommitted'], warnings }
  const tracked = trackedFiles(root, head)
  const prot = protectedPatterns(spec)
  if (!tracked.some(p => matchesAny(p, spec.scope))) errors.push(`no ${snapshot ? '' : 'committed '}file matches scope ${JSON.stringify(spec.scope)}`)
  const both = tracked.filter(p => matchesAny(p, spec.scope) && matchesAny(p, prot))
  if (both.length) warnings.push(`${both.length} file(s) match both scope and protected; protected wins: ${both.slice(0, 5).join(', ')}`)
  const untracked = snapshot ? [] : untrackedFiles(root)

  if (snapshot) {
    for (const p of spec.protected) if (!tracked.some(t => matchesAny(t, [p]))) warnings.push(`protected pattern "${p}" matches no file`)
    if (snapshot.files.length) warnings.push(`checked a snapshot that includes ${snapshot.files.length} uncommitted file(s): ${list(snapshot.files)}. Commit them before \`peira run\`, which measures committed code only.`)
  } else {
    // An evaluator, guard or prepare file that exists but is not committed is the usual cause of a
    // failing check: a run checks out commits, so the file is simply not there. Say so first.
    const missing = commandPaths(spec).filter(p => untracked.some(f => matchesAny(f, [p])) && !tracked.some(f => matchesAny(f, [p])))
    for (const p of missing) errors.push(`${p} is not committed; a run measures committed code only. Commit it and run check again (or check the working tree first with --include-uncommitted).`)
    for (const p of spec.protected) {
      if (tracked.some(t => matchesAny(t, [p]))) continue
      const loose = untracked.filter(f => matchesAny(f, [p]))
      warnings.push(`protected pattern "${p}" matches no committed file${loose.length ? `; uncommitted files that match: ${list(loose)}` : ''}`)
    }
    const dirty = dirtyPaths(root)
    const reported = new Set(untracked.filter(f => missing.some(p => matchesAny(f, [p]))))
    const rest = dirty.filter(p => !reported.has(p))
    if (rest.length) warnings.push(`${rest.length} uncommitted change(s) will not be part of the baseline: ${list(rest)}`)
  }
  if (spec.agent.adapter === 'claude') {
    const bin = process.env.PEIRALOOP_CLAUDE_BIN || 'claude'
    const r = spawnSync(bin, ['--version'], { encoding: 'utf8' })
    if (r.status !== 0) errors.push(`\`${bin} --version\` failed; the claude adapter needs Claude Code on PATH`)
    if (process.platform === 'win32') errors.push('the claude adapter needs the Claude Code sandbox, which is not available on native Windows')
  }
  return { errors, warnings, head, snapshot }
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
export async function check(root, { calibrate = false, includeUncommitted = false, log = () => {} } = {}) {
  const { spec, errors } = loadSpec(root)
  if (errors.length) return { ok: false, errors, warnings: [] }
  const st = staticChecks(root, spec, { includeUncommitted })
  if (st.errors.length) return { ok: false, errors: st.errors, warnings: st.warnings }
  const pinned = protectedFiles(root, st.head, spec)
  const out = {
    ok: false, errors: [], warnings: st.warnings, evaluatorId: evaluatorId(spec, pinned), protectedFiles: pinned.length, head: st.head,
    snapshot: st.snapshot ? { commit: st.snapshot.commit, uncommittedFiles: st.snapshot.files } : null,
  }
  const where = st.snapshot ? 'the snapshot' : 'HEAD'
  const id = `check-${newRunId()}`
  const paths = worktreePaths(root, id)
  try {
    log(st.snapshot ? 'checking out a snapshot of the working tree into a fresh worktree' : 'checking out HEAD into a fresh worktree')
    const a = await prepareDir(root, paths.a, st.head, spec, pinned)
    if (!a.ok) { out.errors.push(a.reason + (a.log ? `\n${a.log}` : '')); return out }
    const guards = await runGuards(spec, a.dir)
    out.guards = guards.map(g => ({ name: g.name, ok: g.ok, wallMs: g.wallMs }))
    const bad = guards.find(g => !g.ok)
    if (bad) { out.errors.push(`guard "${bad.name}" fails on ${where}${bad.log ? `:\n${bad.log}` : ''}`); return out }
    log('running the evaluator')
    const r = await evaluateOnce(spec, a.dir)
    if (!r.ok) {
      out.errors.push(`evaluator ${r.error}: ${r.detail}${r.log ? `\n${r.log}` : ''}`)
      if (r.error !== 'missing_metric' && r.error !== 'parse') out.errors.push('The evaluator runs in a fresh checkout of committed files. If it needs files that git ignores, such as node_modules or build output, set evaluator.prepare to install or build them.')
      return out
    }
    out.metrics = r.metrics
    const cons = checkConstraints(spec, [r])
    out.constraints = cons
    const broken = cons.filter(c => !c.ok)
    if (broken.length) { out.errors.push(`${where} already violates: ${broken.map(c => `${c.metric} ${c.op} ${c.value} (observed ${c.observed})`).join(', ')}`); return out }
    if (calibrate) {
      log(`calibrating: measuring ${where} against itself`)
      const b = await prepareDir(root, paths.b, st.head, spec, pinned)
      if (!b.ok) { out.errors.push(b.reason); return out }
      const c = await compare(spec, { a: a.dir, b: b.dir, seed: `${id}:calibration`, fixedBlocks: calibrationBlocks(spec) })
      if (c.status !== 'decided') { out.errors.push(c.reason + (c.log ? `\n${c.log}` : '')); return out }
      const { mode, delta } = threshold(spec.objective.minEffect)
      out.calibration = { kind: spec.evaluator.kind, blocks: c.blocks.length, aaEffect: c.summary.effect, aaEffectCi: c.summary.effectCi, mode }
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
