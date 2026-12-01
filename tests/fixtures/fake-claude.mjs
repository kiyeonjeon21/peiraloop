#!/usr/bin/env node
// Stands in for `claude -p` in adapter tests. Records its arguments, edits src/value.txt as
// FAKE_CLAUDE_PLAN says for the trial named in the prompt, and prints a result shaped like
// Claude Code's --output-format json, spending what FAKE_CLAUDE_COST says (capped by the budget).
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('0.0.0 (fake)'); process.exit(0) }
const prompt = readFileSync(0, 'utf8')
const trial = (prompt.match(/running trial (t\d+)/) || [])[1]
const plan = JSON.parse(process.env.FAKE_CLAUDE_PLAN || '{}')
const budget = Number(args[args.indexOf('--max-budget-usd') + 1])
const settings = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8'))
if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ trial, args, settings, cwd: process.cwd(), promptLength: prompt.length }) + '\n')
const a = plan[trial] || { status: 'no_idea' }
if (a.crash) { console.error('boom'); process.exit(3) }
if (a.set !== undefined) writeFileSync('src/value.txt', `${a.set}\n`)
const cost = Math.min(Number(process.env.FAKE_CLAUDE_COST || 0.1), budget)
const result = {
  type: 'result', subtype: a.subtype || 'success', is_error: false, num_turns: 4, session_id: 'fake',
  total_cost_usd: cost,
  modelUsage: { 'claude-fake': { inputTokens: 10, outputTokens: 200, cacheReadInputTokens: 1000, cacheCreationInputTokens: 50, costUSD: cost } },
  permission_denials: [],
  structured_output: a.subtype ? undefined : { status: a.status || 'changed', hypothesis: `fake ${trial}`, rationale: 'fake', selfMeasured: a.selfMeasured },
}
console.log(JSON.stringify(result))
