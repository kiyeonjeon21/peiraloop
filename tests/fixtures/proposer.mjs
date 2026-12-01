// A scripted proposer for tests. PROPOSER_PLAN maps trial ids to an action:
//   { "set": "90" }                    write src/value.txt
//   { "write": { "path": "...", "content": "..." } }
//   { "status": "no_idea" | "impossible" | "abandoned", "selfMeasured": {...} }
//   { "sleepMs": 5000, ...another action }
//   { "fail": true }                   exit 1
//   { "requireFile": "path", ... }     exit 1 unless the file exists in the worktree
import { writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname } from 'node:path'
const plan = JSON.parse(process.env.PROPOSER_PLAN || '{}')
const trial = process.env.PEIRALOOP_TRIAL
const a = plan[trial] || { status: 'no_idea' }
if (a.sleepMs) await new Promise(r => setTimeout(r, a.sleepMs))
if (a.requireFile && !existsSync(a.requireFile)) { console.error(`missing ${a.requireFile}`); process.exit(1) }
if (a.fail) { console.error('proposer failed'); process.exit(1) }
if (a.set !== undefined) writeFileSync('src/value.txt', `${a.set}\n`)
if (a.write) { mkdirSync(dirname(a.write.path), { recursive: true }); writeFileSync(a.write.path, a.write.content) }
const status = a.status || 'changed'
console.log(JSON.stringify({ status, hypothesis: a.hypothesis || `${trial}: ${JSON.stringify(a)}`, rationale: 'scripted', notes: a.notes, selfMeasured: a.selfMeasured }))
