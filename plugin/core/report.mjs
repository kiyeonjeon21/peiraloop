// The run report: what was tried, what held up, and what it cost. Generated from the ledger.

import { writeText } from './util.mjs'
import { loadRun, fingerprintDiff } from './ledger.mjs'
import { threshold } from './stats.mjs'
import { fmtEffect } from './brief.mjs'

const usd = x => (typeof x === 'number' ? `$${x.toFixed(2)}` : '-')
const mins = ms => (ms < 60000 ? `${Math.round(ms / 1000)} s` : `${(ms / 60000).toFixed(1)} min`)
const num = v => (typeof v === 'number' && Number.isFinite(v) ? (Number.isInteger(v) ? String(v) : Math.abs(v) >= 100 ? v.toFixed(1) : Number(v.toPrecision(4)).toString()) : '-')
const cell = s => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')

export function summarizeRun(root, runId) {
  const { run, trials, current } = loadRun(root, runId)
  const counts = {}
  for (const t of trials) counts[t.outcome] = (counts[t.outcome] || 0) + 1
  const elapsed = run.sessions.reduce((a, s) => a + (Date.parse(s.end) - Date.parse(s.start)), 0)
  const measured = trials.filter(t => t.verdict?.summary).length
  return { run, trials, current, counts, elapsed, measured }
}

export function renderReport(root, runId) {
  const { run, trials, counts, elapsed, measured } = summarizeRun(root, runId)
  const s = run.spec
  const { mode } = threshold(s.objective.minEffect)
  const eff = x => fmtEffect(x, mode)
  const minEff = mode === 'relative' ? `${(s.objective.minEffect.relative * 100).toFixed(1)}%` : String(s.objective.minEffect.absolute)
  const conf = run.confirmation
  const exact = s.evaluator.kind === 'deterministic'
  const interval = (ci, sep) => (exact ? 'exact' : `95% interval ${ci.map(eff).join(sep)}`)
  const L = []

  L.push(`# peiraloop run ${run.runId}`, '')
  L.push(`Status: **${run.status}**${run.stopReason ? ` (stopped: ${run.stopReason})` : ''}.`)
  if (run.error && run.status === 'failed') L.push('', '```', run.error.split('\n').slice(0, 12).join('\n'), '```')
  L.push('')

  L.push('## Result', '')
  if (!run.best) {
    L.push('No baseline was established, so nothing was measured.')
  } else if (!conf || conf.status === 'skipped') {
    L.push(`No trial was accepted. The baseline (${num(run.baselineValue)}) remains the best verified result.`)
  } else if (conf.status === 'confirmed' || conf.status === 'not_confirmed') {
    L.push(`Best trial: **${run.best.trialId}** (\`${run.best.commit.slice(0, 10)}\`).`)
    const ratio = mode === 'relative' && conf.effect >= 1 ? `${(1 + conf.effect).toFixed(1)}x, ` : ''
    L.push(`Re-measured against the baseline on fresh samples that played no part in selecting it: **${eff(conf.effect)}** (${ratio}${interval(conf.effectCi, ' to ')}), ${num(conf.baseline)} -> ${num(conf.best)} ${s.objective.metric}.`)
    L.push(conf.status === 'confirmed'
      ? `This clears the minimum effect of ${minEff}${exact ? '' : ` at alpha ${s.sampling.alpha}`}.`
      : `This does **not** clear the minimum effect of ${minEff} on fresh samples${conf.improvedAtAll ? ', although the interval excludes no improvement' : ''}. Treat the accepted trials as unverified.`)
  } else {
    L.push(`The confirmation measurement failed: ${conf.reason}.`)
  }
  L.push('')

  L.push('## Experiment', '')
  L.push(`- Objective: ${s.objective.direction} \`${s.objective.metric}\`, minimum effect ${minEff}`)
  if (mode === 'relative') L.push(`- Improvements are relative and positive is better: ${s.objective.direction === 'minimize' ? 'incumbent / candidate - 1, so +100% means half the value' : 'candidate / incumbent - 1'}. Estimates are Hodges-Lehmann medians of paired differences.`)
  L.push(`- Evaluator: \`${s.evaluator.command}\` (${s.evaluator.kind}), evaluator id \`${run.evaluatorId}\``)
  if (s.guards.length) L.push(`- Guards: ${s.guards.map(g => `\`${g.command}\``).join(', ')}`)
  if (s.constraints.length) L.push(`- Constraints: ${s.constraints.map(c => `\`${c.metric} ${c.op} ${c.value}\``).join(', ')}`)
  L.push(`- Scope: ${s.scope.map(p => `\`${p}\``).join(', ')}; protected: ${['.peiraloop/**', ...s.protected].map(p => `\`${p}\``).join(', ')}`)
  L.push(`- Baseline: \`${run.baselineCommit.slice(0, 10)}\`, ${s.objective.metric} = ${num(run.baselineValue)}`)
  if (s.evaluator.kind === 'noisy') L.push(`- Sampling: looks at ${s.sampling.looks.join(', ')} interleaved blocks, alpha ${s.sampling.alpha} per trial split across looks, futility ${s.sampling.futility}`)
  L.push('')

  if (run.calibration) {
    const c = run.calibration
    L.push('## Calibration', '')
    L.push(`- Median evaluator run: ${num(c.medianRunMs)} ms over ${c.blocks} block(s)`)
    if (c.detectableEffect !== undefined) L.push(`- Smallest effect the last look accepts with about 80% power: ${eff(c.detectableEffect)}`)
    if (c.aa) L.push(`- Baseline against itself: ${eff(c.aa.effect)} (95% interval ${c.aa.effectCi.map(eff).join(' to ')})`)
    for (const w of c.warnings || []) L.push(`- Warning: ${w}`)
    L.push('')
  }

  L.push('## Budget', '')
  const b = s.budget
  L.push(`- Time: ${mins(elapsed)} of ${b.maxMinutes} min (measured, active sessions only)`)
  L.push(`- Agent cost: ${usd(run.spend.costUsd)} of ${usd(b.maxCostUsd)} (estimated at list price by the runtime${run.spend.unknownCostCalls ? `; ${run.spend.unknownCostCalls} call(s) with unknown cost were charged at their cap` : ''})`)
  const tk = run.spend.tokens
  L.push(`- Tokens: ${tk.input + tk.cacheRead + tk.cacheWrite} input (${tk.cacheRead} cache reads), ${tk.output} output, over ${run.spend.agentCalls} agent call(s) (measured)`)
  if (conf?.status === 'confirmed' && run.spend.costUsd > 0) L.push(`- Verified improvement ${eff(conf.effect)} for ${usd(run.spend.costUsd)} and ${mins(elapsed)}`)
  L.push('')

  L.push('## Trials', '')
  L.push(`Outcomes: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}.`)
  if (measured) L.push(`${measured} candidate(s) reached a statistical decision; at alpha ${s.sampling.alpha} each, the expected number of false accepts is at most ${(measured * s.sampling.alpha).toFixed(2)}. The confirmation above is the guard against them.`)
  L.push('')
  if (trials.length) {
    L.push('| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |', '|---|---|---|---|---|---|---|')
    for (const t of trials) {
      const sm = t.verdict?.summary
      const e = sm ? `${eff(sm.effect)} (${exact ? 'exact' : sm.effectCi.map(eff).join(', ')})` : '-'
      const why = t.outcome === 'accepted' ? t.hypothesis : `${t.hypothesis ? `${t.hypothesis} - ` : ''}${t.verdict?.reason || ''}`
      L.push(`| ${t.trialId} | ${t.outcome} | ${e} | ${sm?.n ?? '-'} | ${usd(t.agent?.costUsd)}${t.agent?.costKnown === false ? '*' : ''} | ${t.durationMs ? mins(t.durationMs) : '-'} | ${cell(why).slice(0, 300)} |`)
    }
    if (trials.some(t => t.agent?.costKnown === false)) L.push('', '\\* cost unknown, charged at the trial cap.')
    L.push('')
  }

  if (run.environments.length > 1) {
    L.push('## Environment changes', '')
    for (let i = 1; i < run.environments.length; i++) L.push(`- ${fingerprintDiff(run.environments[i - 1], run.environments[i]).join('; ')}`)
    L.push('')
  }

  L.push('## Reproduce and apply', '')
  L.push(`- Every candidate is a commit: \`git log refs/peiraloop/${run.runId}/<trial>\`.`)
  if (run.best && run.best.trialId !== 'baseline') {
    L.push(`- Re-measure the best result: \`peira reproduce best --run ${run.runId}\`.`)
    L.push(`- Create a branch at it (nothing is merged): \`peira apply --run ${run.runId}\`.`)
  }
  L.push(`- Evidence: \`.peiraloop/runs/${run.runId}/\` (\`trials.jsonl\` has every raw sample in run order).`)
  return L.join('\n') + '\n'
}

export function writeReport(root, runId) {
  const { f } = loadRun(root, runId)
  const md = renderReport(root, runId)
  writeText(f.report, md)
  return md
}
