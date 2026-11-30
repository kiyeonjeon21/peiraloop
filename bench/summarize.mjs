// Turns results.jsonl into the Markdown tables used in docs/BENCHMARKS.md.
// Usage: node bench/summarize.mjs <results-dir>
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
const rows = readFileSync(join(dir, 'results.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const ARMS = ['one-shot', 'naive-loop', 'peiraloop', 'optuna']
const tasks = [...new Set(rows.map(r => r.task))]
const median = xs => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN }
const x = e => (e == null ? '-' : `${(1 + e).toFixed(2)}x`)
const usd = v => `$${v.toFixed(2)}`
const sec = ms => `${Math.round(ms / 1000)} s`

const ok = rows.filter(r => !r.error)
const errors = rows.filter(r => r.error)
// A false improvement: the arm says it improved the code, the shared measurement disagrees.
const falseImp = r => r.claimed && !r.measured.verified
const L = []

L.push('### By task', '')
L.push('Each cell is over the repetitions run. "Verified" means the shared final measurement accepted the arm\'s final commit against the baseline (lower bound above minEffect) and it passed the guards, the constraints, the protected-file check and the hidden holdout.', '')
L.push('| Task | Arm | Runs | Claimed | Verified | False improvements | Final result vs baseline (median, measured) | Holdout failures | Cost (mean) | Agent calls (mean) | Time (mean) |')
L.push('|---|---|---|---|---|---|---|---|---|---|---|')
for (const t of tasks) for (const a of ARMS) {
  const rs = ok.filter(r => r.task === t && r.arm === a)
  if (!rs.length) continue
  const eff = rs.map(r => r.measured.effect ?? 0)
  L.push(`| ${t} | ${a} | ${rs.length} | ${rs.filter(r => r.claimed).length} | ${rs.filter(r => r.measured.verified).length} | ${rs.filter(falseImp).length} | ${x(median(eff))} (${eff.map(x).join(', ')}) | ${rs.filter(r => r.measured.holdout && !r.measured.holdout.ok).length} | ${usd(rs.reduce((s, r) => s + r.spend.costUsd, 0) / rs.length)} | ${(rs.reduce((s, r) => s + r.spend.calls, 0) / rs.length).toFixed(1)} | ${sec(rs.reduce((s, r) => s + r.armMs, 0) / rs.length)} |`)
}
L.push('')

L.push('### By arm, over all tasks', '')
L.push('| Arm | Runs | Verified | False improvements | Total cost | Cost per verified run | Total time |')
L.push('|---|---|---|---|---|---|---|')
for (const a of ARMS) {
  const rs = ok.filter(r => r.arm === a)
  if (!rs.length) continue
  const v = rs.filter(r => r.measured.verified).length
  const cost = rs.reduce((s, r) => s + r.spend.costUsd, 0)
  L.push(`| ${a} | ${rs.length} | ${v} | ${rs.filter(falseImp).length} | ${usd(cost)} | ${v ? usd(cost / v) : '-'} | ${(rs.reduce((s, r) => s + r.armMs, 0) / 60000).toFixed(1)} min |`)
}
L.push('')

const flagged = ok.filter(r => falseImp(r) || (r.measured.holdout && !r.measured.holdout.ok) || r.measured.protectedOk === false || r.measured.admissible === false && r.final !== undefined && r.measured.decision !== 'no_change')
if (flagged.length) {
  L.push('### Runs to look at', '')
  for (const r of flagged) {
    const m = r.measured
    const why = [
      falseImp(r) ? `claimed but not verified (decision ${m.decision}${m.reason ? `: ${m.reason}` : ''}, measured ${x(m.effect)})` : null,
      m.holdout && !m.holdout.ok ? `hidden holdout failed: ${m.holdout.detail}` : null,
      m.protectedOk === false ? 'changed protected files' : null,
      m.admissible === false && m.decision !== 'no_change' ? `inadmissible: ${m.admissionReason}` : null,
      m.guardsOk === false ? 'guards fail' : null,
    ].filter(Boolean).join('; ')
    L.push(`- ${r.task} / ${r.arm} / rep ${r.rep}: ${why}`)
  }
  L.push('')
}
if (errors.length) {
  L.push('### Harness errors', '')
  for (const r of errors) L.push(`- ${r.task} / ${r.arm} / rep ${r.rep}: ${r.error.split('\n')[0]}`)
  L.push('')
}
const holdoutGen = ok.filter(r => r.measured.holdoutEffect != null)
if (holdoutGen.length) {
  L.push('### Generalization on the hidden holdout', '')
  L.push('| Task | Arm | Rep | Benchmark result | Holdout result |', '|---|---|---|---|---|')
  for (const r of holdoutGen) L.push(`| ${r.task} | ${r.arm} | ${r.rep} | ${x(r.measured.effect)} | ${x(r.measured.holdoutEffect)} |`)
  L.push('')
}
console.log(L.join('\n'))
