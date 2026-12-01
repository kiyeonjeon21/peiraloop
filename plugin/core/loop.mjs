// The experiment loop. Everything here is deterministic code; the only model call is the
// adapter's propose() in each trial.

import { unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { writeJSON } from './util.mjs'
import { median as med, threshold, detectableEffect, toUserScale, lookPlan, hodgesLehmann } from './stats.mjs'
import { protectedFiles, evaluatorId } from './spec.mjs'
import {
  headCommit, treeOf, dirtyPaths, worktreePaths, checkout, removeWorktrees, commitCandidate,
  setRef, refName, admit, verifyProtected,
} from './workspace.mjs'
import { compare, runGuards, runShell } from './measure.mjs'
import { buildBrief, PROPOSAL_SCHEMA } from './brief.mjs'
import * as claude from './adapters/claude.mjs'
import * as command from './adapters/command.mjs'
import {
  files, saveRun, loadRun, appendTrial, writeLog, acquireLock, releaseLock, fingerprint,
  fingerprintDiff, newRunId, ensureStateDir, listRuns, RECORD_VERSION,
} from './ledger.mjs'
import { writeReport } from './report.mjs'

export const OUTCOMES = ['accepted', 'rejected', 'inconclusive', 'invalid', 'duplicate', 'self_rejected', 'no_change', 'gave_up', 'agent_error', 'evaluator_error', 'budget_cut', 'interrupted']
const MIN_CALL_USD = 0.05

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

export async function startRun({ root, spec, options = {}, log = () => {} }) {
  const baselineCommit = headCommit(root)
  if (!baselineCommit) throw new Error('the repository has no commits; commit the code to optimize first')
  const dirty = dirtyPaths(root)
  if (dirty.length) log(`note: ${dirty.length} uncommitted change(s) are not part of the baseline (${dirty.slice(0, 3).join(', ')}${dirty.length > 3 ? ', ...' : ''}). They are left untouched.`)
  const pinned = protectedFiles(root, baselineCommit, spec)
  const evalId = evaluatorId(spec, pinned)

  const previous = listRuns(root).map(id => { try { return loadRun(root, id).run } catch { return null } }).filter(Boolean).pop()
  if (previous && previous.evaluatorId !== evalId && !options.newEvaluator) {
    throw new Error(`the evaluator changed since run ${previous.runId} (${previous.evaluatorId} -> ${evalId}). Results under different evaluators are never compared. Re-run with --new-evaluator to confirm the change.`)
  }

  ensureStateDir(root)
  const runId = newRunId()
  acquireLock(root, runId)
  const f = files(root, runId)
  const now = new Date().toISOString()
  const run = {
    schemaVersion: RECORD_VERSION,
    runId, createdAt: now, status: 'running', stopReason: null, error: null,
    pluginVersion: options.version || null,
    spec, evaluatorId: evalId, previousEvaluatorId: previous?.evaluatorId ?? null,
    baselineCommit, baselineTree: treeOf(root, baselineCommit), protectedFiles: pinned,
    environments: [fingerprint(root, baselineCommit)],
    sessions: [{ start: now, end: now }],
    spend: { costUsd: 0, unknownCostCalls: 0, agentCalls: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
    slots: { incumbent: 'a' },
    calibration: null, baselineValue: null, best: null, confirmation: null,
    options: { allowUnderpowered: Boolean(options.allowUnderpowered) },
  }
  saveRun(f, run)
  setRef(root, refName(runId, 'baseline'), baselineCommit)
  log(`run ${runId}: evaluator ${evalId}, baseline ${baselineCommit.slice(0, 10)}`)
  return execute({ root, runId, f, run, trials: [], log })
}

export async function resumeRun({ root, runId, log = () => {} }) {
  const { run, trials, current, f } = loadRun(root, runId)
  if (run.status === 'finished') throw new Error(`run ${runId} is already finished; start a new run instead`)
  acquireLock(root, runId)
  const now = new Date().toISOString()
  run.sessions.push({ start: now, end: now })
  run.status = 'running'
  run.error = null
  const fp = fingerprint(root, run.baselineCommit)
  const lastFp = run.environments[run.environments.length - 1]
  if (fp.id !== lastFp.id) {
    run.environments.push(fp)
    log(`note: the environment changed since the last session: ${fingerprintDiff(lastFp, fp).join('; ')}. Each comparison re-measures both sides, so trials stay valid; comparisons across sessions are flagged in the report.`)
  }
  if (current) {
    const charged = current.agent ? 0 : current.phase === 'agent' ? trialBudget(run) : 0
    if (charged) { run.spend.costUsd += charged; run.spend.unknownCostCalls += 1 }
    const record = {
      ...(current.record || {}),
      runId, trialId: current.trialId, startedAt: current.startedAt, endedAt: now,
      evaluatorId: run.evaluatorId, outcome: 'interrupted',
      verdict: { outcome: 'interrupted', reason: `process stopped during ${current.phase}` },
      agent: current.agent || { costUsd: charged || null, costKnown: false, costKind: 'assumed_cap' },
    }
    appendTrial(f, record)
    trials.push(record)
    unlinkSync(f.current)
    log(`closed interrupted trial ${current.trialId} (${current.phase})`)
  }
  removeWorktrees(root, runId)
  saveRun(f, run)
  log(`resuming run ${runId} after ${trials.length} trial(s)`)
  return execute({ root, runId, f, run, trials, log })
}

// ---------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------

function trialBudget(run) {
  const b = run.spec.budget
  return Math.max(0, Math.min(b.maxTrialCostUsd, b.maxCostUsd - run.spend.costUsd))
}

function elapsedMs(run) {
  return run.sessions.reduce((a, s) => a + (Date.parse(s.end) - Date.parse(s.start)), 0)
}

function heartbeat(run) {
  run.sessions[run.sessions.length - 1].end = new Date().toISOString()
}

// The run in progress in this process, so a signal can record it as interrupted.
let activeCtx = null

// Called on SIGINT or SIGTERM after child processes are killed. The in-flight trial marker is
// kept, so the next resume records that trial as interrupted and charges what it may have spent.
export function interrupt(signal) {
  const ctx = activeCtx
  if (!ctx) return
  ctx.run.status = 'interrupted'
  ctx.run.stopReason = `signal ${signal}`
  heartbeat(ctx.run)
  saveRun(ctx.f, ctx.run)
  releaseLock(ctx.root)
}

export async function execute(ctx) {
  const { root, runId, run, log } = ctx
  activeCtx = ctx
  ctx.spec = run.spec
  ctx.paths = worktreePaths(root, runId)
  ctx.slotState = { a: null, b: null }
  ctx.stop = null
  ctx.adapter = run.spec.agent.adapter === 'command' ? command : claude
  ctx.elapsed = () => { heartbeat(run); return elapsedMs(run) }
  try {
    if (!run.best) {
      const ok = await calibrate(ctx)
      if (!ok) return finish(ctx, 'failed')
    }
    for (;;) {
      const reason = stopReason(ctx)
      if (reason) { run.stopReason = reason; break }
      await trial(ctx)
      if (ctx.stop) { run.stopReason = ctx.stop; break }
    }
    await confirm(ctx)
    return finish(ctx, 'finished')
  } catch (e) {
    run.error = e.stack || String(e)
    log(`error: ${e.message}`)
    return finish(ctx, 'failed')
  }
}

function finish(ctx, status) {
  const { root, runId, run, f } = ctx
  activeCtx = null
  run.status = status
  heartbeat(run)
  saveRun(f, run)
  removeWorktrees(root, runId)
  const report = writeReport(root, runId)
  releaseLock(root)
  ctx.log(`run ${runId} ${status}${run.stopReason ? ` (${run.stopReason})` : ''}; report: ${f.report}`)
  return { runId, status, stopReason: run.stopReason, report }
}

function minTrialMs(ctx) {
  const c = ctx.run.calibration
  const looks = ctx.spec.sampling.looks
  const runs = ctx.spec.evaluator.kind === 'noisy' ? 2 * (looks[0] + ctx.spec.evaluator.warmup) : 3
  return runs * (c?.medianRunMs ?? 0) + (c?.prepareMs ?? 0) + (c?.guardsMs ?? 0) + 30000
}

function reserveMs(ctx) {
  const c = ctx.run.calibration
  const s = ctx.spec
  const runs = s.evaluator.kind === 'noisy' ? 2 * (s.sampling.confirmBlocks + s.evaluator.warmup) : 3
  return runs * (c?.medianRunMs ?? 0) + (c?.prepareMs ?? 0)
}

function remainingForTrialsMs(ctx) {
  return ctx.spec.budget.maxMinutes * 60000 - reserveMs(ctx) - ctx.elapsed()
}

export function trailingNonAccepts(trials) {
  let n = 0
  for (let i = trials.length - 1; i >= 0 && trials[i].outcome !== 'accepted'; i--) n++
  return n
}

function stopReason(ctx) {
  const { run, trials, spec } = ctx
  const b = spec.budget
  if (trials.length >= b.maxTrials) return 'max_trials'
  if (trailingNonAccepts(trials) >= b.maxConsecutiveNonAccepts) return 'no_progress'
  if (remainingForTrialsMs(ctx) < minTrialMs(ctx)) return 'time_budget'
  if (spec.agent.adapter === 'claude' && trialBudget(run) < MIN_CALL_USD) return 'cost_budget'
  return null
}

// Put `commit` in a measurement slot, verify its evaluator files, and prepare it.
async function place(ctx, slot, commit) {
  if (ctx.slotState[slot] === commit) return { ok: true, dir: ctx.slotState[`${slot}Dir`] }
  ctx.slotState[slot] = null
  const dir = checkout(ctx.root, ctx.paths[slot], commit)
  const v = verifyProtected(dir, ctx.spec, ctx.run.protectedFiles)
  if (!v.ok) return { ok: false, kind: 'protected', reason: `evaluator files differ from the pinned ones: ${v.diff.slice(0, 5).join(', ') || 'working tree not clean'}` }
  let prepareMs = 0
  if (ctx.spec.evaluator.prepare) {
    const r = await runShell(ctx.spec.evaluator.prepare, dir, ctx.spec, ctx.spec.evaluator.prepareTimeoutSec)
    prepareMs = r.wallMs
    if (!r.ok) return { ok: false, kind: 'prepare', reason: `prepare ${r.timedOut ? 'timed out' : `exited with ${r.exit}`}`, log: (r.stderr || r.stdout).slice(-3000) }
  }
  ctx.slotState[slot] = commit
  ctx.slotState[`${slot}Dir`] = dir
  return { ok: true, dir, prepareMs }
}

const other = slot => (slot === 'a' ? 'b' : 'a')

// ---------------------------------------------------------------------------
// Calibration: the baseline against itself
// ---------------------------------------------------------------------------

async function calibrate(ctx) {
  const { run, spec, log } = ctx
  const fail = msg => { run.stopReason = 'calibration_failed'; run.error = msg; log(`calibration failed: ${msg}`); return false }
  log('calibrating: measuring the baseline against itself')
  const pa = await place(ctx, 'a', run.baselineCommit)
  if (!pa.ok) return fail(`${pa.reason}${pa.log ? `\n${pa.log}` : ''}`)
  const pb = await place(ctx, 'b', run.baselineCommit)
  if (!pb.ok) return fail(pb.reason)
  const guards = await runGuards(spec, pa.dir)
  const badGuard = guards.find(g => !g.ok)
  if (badGuard) return fail(`guard "${badGuard.name}" fails on the baseline${badGuard.log ? `:\n${badGuard.log}` : ''}`)
  const r = await compare(spec, { a: pa.dir, b: pb.dir, seed: `${run.runId}:calibration`, fixedBlocks: calibrationBlocks(spec) })
  writeJSON(join(ctx.f.dir, 'calibration.json'), { blocks: r.blocks, warmup: r.warmup, summary: r.summary ?? null, status: r.status })
  if (r.status !== 'decided') return fail(`${r.reason}${r.log ? `\n${r.log}` : ''}`)
  if (spec.evaluator.kind === 'deterministic' && r.summary.incumbent !== r.summary.candidate) {
    return fail(`evaluator is not deterministic: two checkouts of the same commit gave ${r.summary.incumbent} and ${r.summary.candidate}; set evaluator.kind to "noisy"`)
  }
  const bad = r.constraints.filter(c => !c.ok)
  if (bad.length) return fail(`the baseline already violates: ${bad.map(c => `${c.metric} ${c.op} ${c.value} (observed ${c.observed})`).join(', ')}`)

  const allRuns = r.blocks.flatMap(b => [b.a, b.b, b.bRepeat].filter(Boolean))
  const { mode, delta } = threshold(spec.objective.minEffect)
  const cal = {
    blocks: r.blocks.length,
    baselineValue: r.summary.incumbent,
    medianRunMs: med(allRuns.map(x => x.wallMs)),
    prepareMs: Math.max(pa.prepareMs || 0, pb.prepareMs || 0),
    guardsMs: guards.reduce((a, g) => a + g.wallMs, 0),
    warnings: [],
  }
  if (spec.evaluator.kind === 'noisy') {
    const diffs = r.blocks.map(b => b.diff)
    const plan = lookPlan(spec.sampling)
    const detectable = detectableEffect(diffs, { delta, n: plan.looks[plan.looks.length - 1], alphaLook: plan.alphaLook })
    const noise = detectable - delta
    cal.aa = { estimate: r.summary.estimate, ci: r.summary.ci, effect: r.summary.effect, effectCi: r.summary.effectCi }
    cal.detectableEffect = toUserScale(detectable, mode)
    // At 99% so that chance alone raises this about once in a hundred runs.
    const bias = hodgesLehmann(diffs, { lowerAlpha: 0.005, upperAlpha: 0.005 })
    if (bias.lower > 0 || bias.upper < 0) {
      cal.warnings.push(`the two measurement checkouts may differ systematically on identical code (A/A ${fmt(toUserScale(bias.estimate, mode), mode)}, 99% interval excludes zero); measurements may depend on the checkout path. Run \`peira check --calibrate\` again to see whether it persists.`)
    }
    const msg = `with the observed noise, a true improvement of about ${fmt(cal.detectableEffect, mode)} is needed to be accepted reliably (minEffect is ${fmt(toUserScale(delta, mode), mode)})`
    log(msg)
    if (delta > 0 && noise > delta) {
      cal.warnings.push(msg)
      if (!run.options.allowUnderpowered) {
        run.calibration = cal
        return fail(`the evaluator is too noisy for this minEffect: ${msg}. Raise objective.minEffect, add larger sampling.looks, reduce noise in the benchmark, or pass --allow-underpowered.`)
      }
    }
  }
  for (const w of cal.warnings) log(`warning: ${w}`)
  run.calibration = cal
  run.baselineValue = cal.baselineValue
  run.best = { trialId: 'baseline', commit: run.baselineCommit, tree: run.baselineTree, value: cal.baselineValue }
  run.slots.incumbent = 'a'
  saveRun(ctx.f, run)
  log(`baseline ${spec.objective.metric} = ${cal.baselineValue}`)
  return true
}

// More blocks than the first look, so the noise estimate is not at the mercy of one outlier.
export function calibrationBlocks(spec) {
  return spec.evaluator.kind === 'noisy' ? Math.max(spec.sampling.looks[0], 12) : null
}

function fmt(x, mode) {
  return mode === 'relative' ? `${(x * 100).toFixed(1)}%` : String(Number(x.toPrecision(4)))
}

// ---------------------------------------------------------------------------
// One trial
// ---------------------------------------------------------------------------

async function trial(ctx) {
  const { root, runId, run, spec, f, log, trials } = ctx
  const trialId = `t${trials.length + 1}`
  const startedAt = new Date().toISOString()
  const best = run.best
  const marker = { trialId, phase: 'agent', startedAt }
  writeJSON(f.current, marker)
  log(`${trialId}: asking the agent for a change to ${best.trialId}`)

  const agentDir = checkout(root, ctx.paths.agent, best.commit)
  // The agent needs dependencies and build output too, to run tests or the benchmark itself.
  // Ignored files persist in the worktree, so this runs when the code under it changes.
  if (spec.evaluator.prepare && ctx.agentPrepared !== best.commit) {
    const pr = await runShell(spec.evaluator.prepare, agentDir, spec, spec.evaluator.prepareTimeoutSec)
    if (!pr.ok) log(`${trialId}: warning: prepare failed in the agent worktree (exit ${pr.exit}); the agent may not be able to run tests`)
    ctx.agentPrepared = best.commit
  }
  const prompt = buildBrief({ spec, run, trials, trialId })
  const budgetUsd = trialBudget(run)
  const timeoutMs = Math.max(60000, Math.min(spec.agent.timeoutMin * 60000, remainingForTrialsMs(ctx)))
  const settings = claude.agentSettings({ spec, mainRoot: root, worktree: agentDir, deniedDirs: [ctx.paths.a, ctx.paths.b] })
  const res = await ctx.adapter.propose({
    spec, worktree: agentDir, prompt, schema: PROPOSAL_SCHEMA, budgetUsd, timeoutMs,
    settingsPath: join(f.dir, 'agent-settings.json'), settings, runDir: f.dir, trialId,
    context: { trialId, best, baselineValue: run.baselineValue, trials: trials.map(t => ({ trialId: t.trialId, outcome: t.outcome, hypothesis: t.hypothesis, effect: t.verdict?.summary?.effect ?? null })) },
  })

  run.spend.agentCalls += 1
  if (res.costKnown) run.spend.costUsd += res.costUsd || 0
  else { run.spend.costUsd += budgetUsd; run.spend.unknownCostCalls += 1 }
  if (res.tokens) for (const k of Object.keys(run.spend.tokens)) run.spend.tokens[k] += res.tokens[k] || 0
  const agent = {
    adapter: spec.agent.adapter, ok: res.ok, error: res.error, durationMs: res.durationMs,
    costUsd: res.costKnown ? res.costUsd : budgetUsd, costKnown: res.costKnown, costKind: res.costKnown ? res.costKind : 'assumed_cap',
    budgetUsd: spec.agent.adapter === 'claude' ? budgetUsd : null, tokens: res.tokens, turns: res.turns, models: res.models, subtype: res.subtype,
    log: writeLog(f, `${trialId}-agent.json`, { prompt, result: res }),
  }
  marker.phase = 'admit'
  marker.agent = agent
  writeJSON(f.current, marker)
  saveRun(f, run)

  const p = res.proposal || {}
  const record = {
    runId, trialId, parent: best.trialId, parentCommit: best.commit, evaluatorId: run.evaluatorId,
    environment: run.environments[run.environments.length - 1].id,
    startedAt, hypothesis: p.hypothesis || null, rationale: p.rationale || null, notes: p.notes || null, agent,
  }
  const done = (outcome, reason, extra = {}) => {
    record.endedAt = new Date().toISOString()
    record.durationMs = Date.parse(record.endedAt) - Date.parse(startedAt)
    record.outcome = outcome
    record.verdict = { outcome, reason, ...(extra.verdict || {}) }
    Object.assign(record, extra.record || {})
    appendTrial(f, record)
    trials.push(record)
    unlinkSync(f.current)
    saveRun(f, run)
    const s = record.verdict.summary
    log(`${trialId}: ${outcome}${s ? ` (${fmt(s.effect, threshold(spec.objective.minEffect).mode)})` : ''}${reason ? `: ${reason}` : ''}`)
  }

  if (!res.ok) return done('agent_error', res.error)
  if (p.status === 'abandoned') {
    // The agent implemented an idea and its own runs said no. Keep the tried diff as a commit for
    // the record and for duplicate detection, but do not measure it: the agent's numbers are
    // recorded as unverified. The next trial starts from the best commit, so nothing is reverted.
    const c = commitCandidate(agentDir, best.commit, `peiraloop ${runId} ${trialId} (abandoned): ${p.hypothesis}`.slice(0, 2000))
    if (!c.empty) {
      setRef(root, refName(runId, trialId), c.commit)
      Object.assign(record, { commit: c.commit, tree: c.tree, changedFiles: c.files, diffStat: c.stat })
    }
    const sm = p.selfMeasured
    record.selfMeasured = sm ? { ...sm, verified: false } : null
    return done('self_rejected', `agent tried it and measured it as not better${sm ? ` (${sm.candidate} against ${sm.incumbent})` : ''}; agent's own measurement, unverified`)
  }
  if (p.status === 'no_idea') return done('no_change', 'agent had no worthwhile idea')
  if (p.status === 'impossible') { ctx.stop = 'agent_gave_up'; return done('gave_up', p.rationale.slice(0, 300)) }

  const c = commitCandidate(agentDir, best.commit, `peiraloop ${runId} ${trialId}: ${p.hypothesis}`.slice(0, 2000))
  if (c.empty) return done('invalid', 'no changes')
  setRef(root, refName(runId, trialId), c.commit)
  Object.assign(record, { commit: c.commit, tree: c.tree, changedFiles: c.files, diffStat: c.stat })
  const seen = new Map([[run.baselineTree, 'baseline'], ...trials.filter(t => t.tree).map(t => [t.tree, t.trialId])])
  const adm = admit(spec, c.files, c.tree, seen)
  if (!adm.ok) return done(adm.outcome, adm.reason)

  marker.phase = 'measure'
  marker.record = record
  writeJSON(f.current, marker)
  const incSlot = run.slots.incumbent
  const candSlot = other(incSlot)
  const pi = await place(ctx, incSlot, best.commit)
  if (!pi.ok) { ctx.stop = 'evaluator_error'; return done('evaluator_error', `incumbent: ${pi.reason}`, { verdict: { log: pi.log } }) }
  const pc = await place(ctx, candSlot, c.commit)
  if (!pc.ok) return done(pc.kind === 'protected' ? 'invalid' : 'rejected', `candidate: ${pc.reason}`, { verdict: { log: pc.log } })
  log(`${trialId}: measuring ${c.stat || ''}`.trim())
  const guards = await runGuards(spec, pc.dir)
  const badGuard = guards.find(g => !g.ok)
  if (badGuard) return done('rejected', `guard "${badGuard.name}" failed`, { verdict: { guards, log: badGuard.log } })

  const cmp = await compare(spec, {
    a: pi.dir, b: pc.dir, seed: `${runId}:${trialId}`,
    keepGoing: () => remainingForTrialsMs(ctx) > 0,
  })
  const measurement = { slots: { incumbent: incSlot, candidate: candSlot }, warmup: cmp.warmup, blocks: cmp.blocks }
  const verdict = { guards, looks: cmp.looks, summary: cmp.summary, constraints: cmp.constraints, log: cmp.log }

  if (cmp.status === 'evaluator_error') { ctx.stop = 'evaluator_error'; return done('evaluator_error', cmp.reason, { verdict, record: { measurement } }) }
  if (cmp.status === 'budget_cut') { ctx.stop = 'time_budget'; return done('budget_cut', cmp.reason, { verdict, record: { measurement } }) }
  if (cmp.status === 'candidate_failed') return done('rejected', cmp.reason, { verdict, record: { measurement } })

  if (cmp.decision === 'accept') {
    const violated = cmp.constraints.filter(x => !x.ok)
    if (violated.length) {
      return done('rejected', `constraint violated: ${violated.map(x => `${x.metric} ${x.op} ${x.value} (observed ${x.observed})`).join(', ')}`, { verdict, record: { measurement } })
    }
    run.best = { trialId, commit: c.commit, tree: c.tree, value: cmp.summary.candidate }
    run.slots.incumbent = candSlot
    setRef(root, refName(runId, 'best'), c.commit)
    return done('accepted', null, { verdict, record: { measurement } })
  }
  if (cmp.decision === 'inconclusive') return done('inconclusive', 'the difference could not be resolved within the sampling budget', { verdict, record: { measurement } })
  return done('rejected', cmp.summary.effect < 0 ? 'worse than the incumbent' : 'improvement below minEffect', { verdict, record: { measurement } })
}

// ---------------------------------------------------------------------------
// Confirmation: the final best against the baseline, on fresh samples
// ---------------------------------------------------------------------------

async function confirm(ctx) {
  const { run, spec, log, f } = ctx
  if (!run.best || run.best.trialId === 'baseline') {
    run.confirmation = { status: 'skipped', reason: 'no trial was accepted' }
    return
  }
  log(`confirming ${run.best.trialId} against the baseline on fresh samples`)
  const bestSlot = run.slots.incumbent
  const baseSlot = other(bestSlot)
  const pb = await place(ctx, bestSlot, run.best.commit)
  const pa = await place(ctx, baseSlot, run.baselineCommit)
  if (!pa.ok || !pb.ok) {
    run.confirmation = { status: 'error', reason: (pa.ok ? pb : pa).reason }
    return
  }
  const fixed = spec.evaluator.kind === 'noisy' ? spec.sampling.confirmBlocks : null
  const r = await compare(spec, { a: pa.dir, b: pb.dir, seed: `${run.runId}:confirmation`, fixedBlocks: fixed })
  const { mode } = threshold(spec.objective.minEffect)
  const out = {
    status: r.status === 'decided' ? (r.decision === 'accept' ? 'confirmed' : 'not_confirmed') : 'error',
    reason: r.reason,
    trialId: run.best.trialId, commit: run.best.commit,
    summary: r.summary, constraints: r.constraints,
    improvedAtAll: r.summary ? r.summary.ci[0] > 0 : null,
    blocks: r.blocks,
  }
  writeJSON(f.confirmation, out)
  run.confirmation = { status: out.status, effect: r.summary?.effect ?? null, effectCi: r.summary?.effectCi ?? null, improvedAtAll: out.improvedAtAll, baseline: r.summary?.incumbent ?? null, best: r.summary?.candidate ?? null }
  log(`confirmation: ${out.status}${r.summary ? `, ${fmt(r.summary.effect, mode)} [${r.summary.effectCi.map(x => fmt(x, mode)).join(', ')}]` : ''}`)
}
