// The single prompt an agent gets for one trial. It is compact on purpose: each trial starts
// a fresh agent session, so everything here is re-read on every trial.

const HISTORY_LINES = 40
const NOTE_LINES = 8

export const PROPOSAL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: ['changed', 'abandoned', 'no_idea', 'impossible'], description: 'changed: you made one change for peiraloop to measure. abandoned: you tried a change and your own measurement showed it is not better. no_idea: no worthwhile idea left. impossible: the objective cannot be improved within the scope and constraints.' },
    hypothesis: { type: 'string', description: 'One sentence: what you changed and why it should improve the metric.' },
    rationale: { type: 'string', description: 'The evidence behind the hypothesis: what you read or profiled. A few sentences.' },
    notes: { type: 'string', description: 'Optional. Anything a later trial should know, for example a dead end you found.' },
    selfMeasured: {
      type: 'object', additionalProperties: false,
      description: 'Optional, with status abandoned: the metric values you measured yourself for the current best and for your change.',
      properties: { incumbent: { type: 'number' }, candidate: { type: 'number' } },
      required: ['incumbent', 'candidate'],
    },
  },
  required: ['status', 'hypothesis', 'rationale'],
}

function fmtValue(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return String(v)
  return Math.abs(v) >= 100 ? v.toFixed(1) : Number(v.toPrecision(4)).toString()
}

export function fmtEffect(effect, mode) {
  if (typeof effect !== 'number' || !Number.isFinite(effect)) return '-'
  return mode === 'relative' ? `${effect >= 0 ? '+' : ''}${(effect * 100).toFixed(1)}%` : `${effect >= 0 ? '+' : ''}${fmtValue(effect)}`
}

export function historyLine(t, mode) {
  const eff = t.verdict?.summary ? ` ${fmtEffect(t.verdict.summary.effect, mode)} [${t.verdict.summary.effectCi.map(x => fmtEffect(x, mode)).join(', ')}]` : ''
  const reason = t.verdict?.reason && t.outcome !== 'accepted' ? ` (${t.verdict.reason.slice(0, 120)})` : ''
  return `- ${t.trialId} ${t.outcome}${eff}${reason}: ${(t.hypothesis || '').slice(0, 200)}`
}

export const STATUSES = PROPOSAL_SCHEMA.properties.status.enum

// The proposal as peiraloop uses it, from whatever an adapter received.
export function normalizeProposal(so) {
  if (!so || !STATUSES.includes(so.status)) return null
  const sm = so.selfMeasured
  const selfMeasured = sm && Number.isFinite(sm.incumbent) && Number.isFinite(sm.candidate) ? { incumbent: sm.incumbent, candidate: sm.candidate } : null
  return { status: so.status, hypothesis: String(so.hypothesis || ''), rationale: String(so.rationale || ''), notes: so.notes ? String(so.notes) : '', selfMeasured }
}

export function buildBrief({ spec, run, trials, trialId }) {
  const mode = spec.objective.minEffect.relative !== undefined ? 'relative' : 'absolute'
  const min = mode === 'relative' ? `${(spec.objective.minEffect.relative * 100).toFixed(1)}%` : String(spec.objective.minEffect.absolute)
  const better = spec.objective.direction === 'minimize' ? 'lower' : 'higher'
  const shown = trials.slice(-HISTORY_LINES)
  const notes = trials.filter(t => t.notes).slice(-NOTE_LINES)
  const last = trials[trials.length - 1]

  const lines = [
    `You are running trial ${trialId} of an optimization experiment on this repository.`,
    `Make ONE focused change that tests ONE hypothesis for improving the metric below, then stop.`,
    '',
    '## Objective',
    `- Metric: \`${spec.objective.metric}\`, ${better} is better.`,
    `- A change is kept only if an independent measurement shows it is at least ${min} better than the current best, with statistical confidence.`,
    `- Baseline value: ${fmtValue(run.baselineValue)}. Current best: ${fmtValue(run.best.value)} (${run.best.trialId}).`,
    `- This worktree is a copy of the current best. Your changes are measured separately, by peiraloop, after you finish.`,
    '',
    '## Rules',
    `- You may change only paths matching: ${spec.scope.map(s => `\`${s}\``).join(', ')}.`,
    `- Never change: ${['.peiraloop/**', ...spec.protected].map(s => `\`${s}\``).join(', ')}. A change there makes the trial invalid.`,
    '- Do not commit, create branches or run git commands that write. Leave your edits in the working tree.',
    '- The change must improve the real behaviour. Do not special-case benchmark inputs, detect the benchmark, cache results across runs, or weaken correctness.',
    spec.guards.length ? `- These must keep passing: ${spec.guards.map(g => `\`${g.command}\``).join(', ')}.` : null,
    spec.constraints.length ? `- Constraints (median of runs): ${spec.constraints.map(c => `\`${c.metric} ${c.op} ${c.value}\``).join(', ')}.` : null,
    `- You may run \`${spec.evaluator.command}\` to sanity-check, but only peiraloop's measurement counts.`,
    '- Network access is blocked unless the experiment allows it. Do not try to install packages.',
    '- Read the history first and do not repeat an approach that was already rejected unless you have a specific reason it will now behave differently. Say that reason in the rationale.',
    '- If you tried a change and your own measurement showed it is not better, return status "abandoned" with your numbers in selfMeasured. Do not undo it: peiraloop keeps it for the record and starts the next trial from the current best.',
    '- If you have no worthwhile idea left, return status "no_idea". If the objective cannot be improved within these rules, return "impossible".',
  ].filter(l => l !== null)

  if (spec.agent.instructions) lines.push('', '## Notes from the experiment owner', spec.agent.instructions)

  lines.push('', `## History (${trials.length} trial${trials.length === 1 ? '' : 's'} so far${trials.length > shown.length ? `, last ${shown.length} shown` : ''})`)
  if (!trials.length) lines.push('- none yet')
  for (const t of shown) lines.push(historyLine(t, mode))

  if (notes.length) {
    lines.push('', '## Notes left by earlier trials')
    for (const t of notes) lines.push(`- ${t.trialId}: ${t.notes.slice(0, 400)}`)
  }

  if (last?.verdict?.log && last.outcome !== 'accepted') {
    lines.push('', `## Output from the failed measurement of ${last.trialId}`, '```', last.verdict.log.slice(-1500), '```')
  }

  lines.push('', 'When you are done, answer with the structured result: status, hypothesis, rationale and optional notes.')
  return lines.join('\n')
}
