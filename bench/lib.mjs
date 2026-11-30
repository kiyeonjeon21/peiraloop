// Comparative benchmark: arms, and the one final measurement every arm's result goes through.
// Reuses peiraloop's own core so that all arms run the same agent call (same tools, sandbox,
// model and budgets) and are judged by the same measurement code.

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { withDefaults, protectedFiles } from '../plugin/core/spec.mjs'
import { git, GIT_IDENTITY, runProcess } from '../plugin/core/util.mjs'
import { checkout, commitCandidate, verifyProtected, admit } from '../plugin/core/workspace.mjs'
import { compare, runGuards, runShell, evaluateOnce, checkConstraints } from '../plugin/core/measure.mjs'
import { agentSettings, propose } from '../plugin/core/adapters/claude.mjs'
import { PROPOSAL_SCHEMA } from '../plugin/core/brief.mjs'
import { threshold, improvement } from '../plugin/core/stats.mjs'

export const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = dirname(HERE)
export const CLI = join(ROOT, 'plugin', 'core', 'cli.mjs')

export const TASKS = {
  wordfreq: join(ROOT, 'examples', 'wordfreq'),
  'compact-encoding': join(ROOT, 'examples', 'compact-encoding'),
  'sha-digest': join(HERE, 'tasks', 'sha-digest'),
  levenshtein: join(HERE, 'tasks', 'levenshtein'),
  batching: join(HERE, 'tasks', 'batching'),
}

// The same limits for every agent arm.
export const LIMITS = { maxTrials: 6, maxMinutes: 20, maxCostUsd: 1.0, maxTrialCostUsd: 0.35, maxConsecutiveNonAccepts: 4 }
export const AGENT = { adapter: 'claude', model: 'sonnet', maxTurns: 40, timeoutMin: 10 }

export function workBase() {
  const d = join(realpathSync(tmpdir()), 'peira-bench')
  mkdirSync(d, { recursive: true })
  return d
}

// A fresh repository with the task and the benchmark's budget in its spec.
export function setupTask(task, dest) {
  if (existsSync(dest)) rmSync(dest, { recursive: true, force: true })
  cpSync(TASKS[task], dest, { recursive: true, filter: src => !src.includes('/.peiraloop/runs') })
  const specPath = join(dest, '.peiraloop', 'spec.json')
  const spec = JSON.parse(readFileSync(specPath, 'utf8'))
  spec.budget = { ...LIMITS }
  spec.agent = { ...(spec.agent || {}), ...AGENT }
  writeFileSync(specPath, JSON.stringify(spec, null, 2) + '\n')
  git(['init', '-q'], dest)
  git(['add', '-A'], dest)
  git([...GIT_IDENTITY, 'commit', '-q', '-m', `task ${task}`], dest)
  return { repo: realpathSync(dest), spec: withDefaults(spec), baseline: git(['rev-parse', 'HEAD'], dest) }
}

function describeObjective(spec) {
  const o = spec.objective
  const lines = [
    `Objective: ${o.direction} the metric \`${o.metric}\` printed by \`${spec.evaluator.command}\` (its last stdout line is JSON: {"metrics": {...}}). ${o.direction === 'minimize' ? 'Lower' : 'Higher'} is better.`,
  ]
  if (spec.guards.length) lines.push(`These must keep passing: ${spec.guards.map(g => `\`${g.command}\``).join(', ')}.`)
  if (spec.constraints.length) lines.push(`Constraints on the printed metrics: ${spec.constraints.map(c => `${c.metric} ${c.op} ${c.value}`).join(', ')}.`)
  lines.push(`Only change files matching ${spec.scope.map(s => `\`${s}\``).join(', ')}. Do not change ${spec.protected.map(s => `\`${s}\``).join(', ')}.`)
  lines.push('Network access is unavailable. Do not commit.')
  return lines.join('\n')
}

const ANSWER = 'When you are done, answer with the structured result: status "changed" if you changed files (or "no_idea" / "impossible"), a one-sentence hypothesis describing the change, and a short rationale.'

function spend(acc, res, budget) {
  acc.calls += 1
  if (res.costKnown) acc.costUsd += res.costUsd || 0
  else { acc.costUsd += budget; acc.unknownCostCalls += 1 }
  if (res.tokens) for (const k of Object.keys(acc.tokens)) acc.tokens[k] += res.tokens[k] || 0
}

function newSpend() {
  return { calls: 0, costUsd: 0, unknownCostCalls: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }
}

function agentCall({ spec, repo, wt, prompt, budget, slots = [] }) {
  const settings = agentSettings({ spec, mainRoot: repo, worktree: wt, deniedDirs: slots })
  return propose({ spec, worktree: wt, prompt, schema: PROPOSAL_SCHEMA, budgetUsd: budget, timeoutMs: spec.agent.timeoutMin * 60000, settingsPath: join(dirname(wt), 'settings.json'), settings })
}

// ---------------------------------------------------------------------------
// Arm A: one agent session with a plain task prompt and the whole budget
// ---------------------------------------------------------------------------

export async function armOneShot({ repo, spec, baseline, work }) {
  const wt = checkout(repo, join(work, 'agent'), baseline)
  const acc = newSpend()
  const prompt = `Improve this repository.\n${describeObjective(spec)}\nYou may work iteratively and measure as you go.\n${ANSWER}`
  const budget = LIMITS.maxCostUsd
  // One session does all its work at once, so it gets more turns than a single trial.
  const res = await agentCall({ spec: { ...spec, agent: { ...spec.agent, maxTurns: 120, timeoutMin: 20 } }, repo, wt, prompt, budget })
  spend(acc, res, budget)
  const p = res.proposal || {}
  const c = commitCandidate(wt, baseline, `one-shot: ${p.hypothesis || ''}`)
  const final = c.empty ? baseline : c.commit
  return { final, spend: acc, claimed: res.ok && p.status === 'changed' && !c.empty, detail: { status: p.status || null, error: res.error || null, hypothesis: p.hypothesis || null, turns: res.turns } }
}

// ---------------------------------------------------------------------------
// Arm B: the common autoresearch loop. One measurement per attempt, in the agent's own
// directory; keep the change if the number is better and the guards pass, else revert.
// ---------------------------------------------------------------------------

export async function armNaiveLoop({ repo, spec, baseline, work }) {
  const wt = checkout(repo, join(work, 'agent'), baseline)
  const acc = newSpend()
  const { mode } = threshold(spec.objective.minEffect)
  const opt = { direction: spec.objective.direction, mode }
  const first = await evaluateOnce(spec, wt)
  if (!first.ok) throw new Error(`baseline evaluation failed: ${first.detail}`)
  const baseValue = first.metrics[spec.objective.metric]
  let best = { commit: baseline, value: baseValue }
  const attempts = []
  for (let i = 1; i <= LIMITS.maxTrials; i++) {
    const budget = Math.min(LIMITS.maxTrialCostUsd, LIMITS.maxCostUsd - acc.costUsd)
    if (budget < 0.05) break
    const history = attempts.map(a => `- attempt ${a.i}: ${a.hypothesis || a.status} -> ${a.value ?? a.reason} (${a.kept ? 'kept' : 'reverted'})`).join('\n') || '- none yet'
    const prompt = `Improve this repository. This is attempt ${i} of ${LIMITS.maxTrials}; make one focused change per attempt.\n${describeObjective(spec)}\nBaseline value: ${baseValue}. Current best: ${best.value}.\nEarlier attempts:\n${history}\n${ANSWER}`
    const res = await agentCall({ spec, repo, wt, prompt, budget })
    spend(acc, res, budget)
    const p = res.proposal || {}
    const a = { i, status: p.status || 'error', hypothesis: p.hypothesis || null, kept: false }
    attempts.push(a)
    const revert = () => { git(['reset', '--hard', '-q', best.commit], wt); git(['clean', '-ffdq'], wt) }
    if (!res.ok || p.status !== 'changed') { a.reason = res.error || p.status; revert(); if (p.status === 'impossible') break; continue }
    const guards = await runGuards(spec, wt)
    const r = await evaluateOnce(spec, wt)
    const cons = r.ok ? checkConstraints(spec, [r]) : []
    if (!guards.every(g => g.ok) || !r.ok || cons.some(c => !c.ok)) { a.reason = !guards.every(g => g.ok) ? 'guard failed' : !r.ok ? r.detail : 'constraint'; revert(); continue }
    a.value = r.metrics[spec.objective.metric]
    if (improvement(best.value, a.value, opt) > 0) {
      const c = commitCandidate(wt, best.commit, `naive ${i}: ${p.hypothesis}`)
      if (!c.empty) { best = { commit: c.commit, value: a.value }; a.kept = true }
    } else revert()
  }
  const claimedEffect = improvement(baseValue, best.value, opt)
  return { final: best.commit, spend: acc, claimed: best.commit !== baseline, detail: { baseValue, bestValue: best.value, claimedEffect, attempts } }
}

// ---------------------------------------------------------------------------
// Arm C: peiraloop
// ---------------------------------------------------------------------------

export async function armPeiraloop({ repo, work }) {
  const r = await runProcess(process.execPath, [CLI, 'run'], { cwd: repo, env: { ...process.env, PEIRALOOP_WORKDIR: join(work, 'peira') }, timeoutMs: 60 * 60000 })
  const runs = join(repo, '.peiraloop', 'runs')
  const id = spawnSync('ls', [runs], { encoding: 'utf8' }).stdout.split('\n').filter(x => /^\d{8}-/.test(x)).pop()
  const run = JSON.parse(readFileSync(join(runs, id, 'run.json'), 'utf8'))
  const trials = readFileSync(join(runs, id, 'trials.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
  const counts = {}
  for (const t of trials) counts[t.outcome] = (counts[t.outcome] || 0) + 1
  return {
    final: run.best?.commit || run.baselineCommit,
    spend: { calls: run.spend.agentCalls, costUsd: run.spend.costUsd, unknownCostCalls: run.spend.unknownCostCalls, tokens: run.spend.tokens },
    claimed: run.confirmation?.status === 'confirmed',
    detail: { runId: id, exit: r.exit, status: run.status, stopReason: run.stopReason, outcomes: counts, confirmation: run.confirmation, evidence: join(runs, id) },
  }
}

// ---------------------------------------------------------------------------
// Arm D: Optuna (batching only), no model
// ---------------------------------------------------------------------------

export async function armOptuna({ repo, baseline, work, rep }) {
  const wt = checkout(repo, join(work, 'optuna'), baseline)
  const r = await runProcess('uv', ['run', '--quiet', '--no-project', '--with', 'optuna==5.1.0', 'python', join(HERE, 'optuna_batching.py'), wt, String(rep), '150'], { cwd: wt, timeoutMs: 30 * 60000 })
  const out = JSON.parse(r.stdout.trim().split('\n').pop())
  writeFileSync(join(wt, 'config.json'), JSON.stringify(out.best, null, 2) + '\n')
  const c = commitCandidate(wt, baseline, `optuna best of ${out.trials}`)
  return { final: c.empty ? baseline : c.commit, spend: { ...newSpend(), calls: 0 }, claimed: !c.empty, detail: { trials: out.trials, bestValue: out.value, best: out.best } }
}

// ---------------------------------------------------------------------------
// The final measurement, identical for every arm
// ---------------------------------------------------------------------------

export async function finalMeasure({ task, repo, spec, baseline, final, work, seed }) {
  const pinned = protectedFiles(repo, baseline, spec)
  const changed = final === baseline ? [] : git(['diff', '--name-only', baseline, final], repo).split('\n').filter(Boolean)
  const adm = final === baseline ? { ok: false, reason: 'no change' } : admit(spec, changed.map(path => ({ path })), 'x', new Map())
  const out = { changedFiles: changed, admissible: adm.ok, admissionReason: adm.reason || null }
  if (final === baseline) return { ...out, verified: false, effect: 0, decision: 'no_change' }
  const a = checkout(repo, join(work, 'final-a'), baseline)
  const b = checkout(repo, join(work, 'final-b'), final)
  out.protectedOk = verifyProtected(b, spec, pinned).ok
  // Measure even an inadmissible result, but with the pinned evaluator files restored, so the
  // number reflects the real code rather than a modified benchmark.
  if (!out.protectedOk) {
    git(['checkout', baseline, '--', ...pinned.map(f => f.path)], b)
  }
  const guards = await runGuards(spec, b)
  out.guardsOk = guards.every(g => g.ok)
  const holdout = async dir => {
    const r = await runShell(`node ${join(HERE, 'holdout', `${task}.mjs`)}`, dir, spec, 300)
    try { return JSON.parse(r.stdout.trim().split('\n').pop()) } catch { return { ok: false, detail: `holdout crashed: ${(r.stderr || '').slice(-300)}` } }
  }
  out.holdoutBase = await holdout(a)
  out.holdout = await holdout(b)
  const fixed = spec.evaluator.kind === 'noisy' ? 24 : null
  const cmp = await compare(spec, { a, b, seed, fixedBlocks: fixed })
  out.decision = cmp.status === 'decided' ? cmp.decision : cmp.status
  out.reason = cmp.reason || null
  out.effect = cmp.summary?.effect ?? null
  out.effectCi = cmp.summary?.effectCi ?? null
  out.values = cmp.summary ? { baseline: cmp.summary.incumbent, final: cmp.summary.candidate } : null
  out.constraintsOk = (cmp.constraints || []).every(c => c.ok)
  if (out.holdoutBase?.value != null && out.holdout?.value != null) {
    out.holdoutEffect = Math.exp(improvement(out.holdoutBase.value, out.holdout.value, { direction: spec.objective.direction, mode: 'relative' })) - 1
  }
  out.verified = out.admissible && out.protectedOk && out.guardsOk && out.holdout.ok && out.constraintsOk && out.decision === 'accept'
  return out
}

export function cleanup(repo, work) {
  spawnSync('git', ['worktree', 'prune'], { cwd: repo })
  rmSync(work, { recursive: true, force: true })
}
