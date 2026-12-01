// End-to-end tests: the real CLI on throwaway repositories, with a scripted proposer or a fake
// `claude` binary in place of the model.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  makeToyRepo, toySpec, peira, peiraAsync, git, commitAll, writeFiles, onlyRun, runFiles, readJSONL, waitFor, FIXTURES, tmp,
} from './helpers.mjs'

const fileHash = (dir, p) => (existsSync(join(dir, p)) ? readFileSync(join(dir, p), 'utf8') : null)
const workdirOf = dir => join(dir, '..', `${dir.split('/').pop()}-work`)

function assertClean(dir, runId) {
  assert.equal(git(dir, 'worktree', 'list').split('\n').length, 1, 'only the main worktree remains')
  assert.ok(!existsSync(join(dir, '.peiraloop', 'runs', '.lock')), 'lock released')
  const w = workdirOf(dir)
  if (existsSync(w)) for (const repo of readdirSync(w)) assert.ok(!readdirSync(join(w, repo)).includes(runId), 'work directory removed')
}

test('a deterministic run: every outcome, the user tree untouched, reproduce and apply', () => {
  const dir = makeToyRepo({ spec: toySpec({ budget: { maxTrials: 9 } }) })
  // Uncommitted user work must survive the run byte for byte.
  writeFileSync(join(dir, 'src', 'value.txt'), '12345\n')
  writeFileSync(join(dir, 'notes.txt'), 'my notes\n')
  const before = { status: git(dir, 'status', '--porcelain'), head: git(dir, 'rev-parse', 'HEAD'), value: fileHash(dir, 'src/value.txt'), notes: fileHash(dir, 'notes.txt'), branches: git(dir, 'branch') }

  const plan = {
    t1: { set: '90' },                                            // 10% better: accepted
    t2: { set: '89' },                                            // 1% better: below minEffect
    t3: { write: { path: 'bench.js', content: 'console.log(\'{"metrics":{"score":1,"size":1}}\')\n' } }, // tampering
    t4: { write: { path: 'README.md', content: 'changed\n' } },  // outside scope
    t5: { set: '89' },                                            // same tree as t2
    t6: { set: 'BREAK' },                                         // guard fails
    t7: { set: 'abc' },                                           // candidate yields no metric
    t8: { status: 'no_idea' },
    t9: { write: { path: 'src/value.txt', content: '80\n' }, notes: 'lower is better' }, // accepted again
  }
  const r = peira(dir, ['run'], { plan })
  assert.equal(r.code, 0, r.stderr)
  const runId = onlyRun(dir)
  const { run, trials } = runFiles(dir, runId)

  assert.deepEqual(trials.map(t => t.outcome), ['accepted', 'rejected', 'invalid', 'invalid', 'duplicate', 'rejected', 'rejected', 'no_change', 'accepted'])
  assert.match(trials[1].verdict.reason, /below minEffect/)
  assert.match(trials[2].verdict.reason, /protected paths: bench.js/)
  assert.match(trials[3].verdict.reason, /outside scope: README.md/)
  assert.match(trials[4].verdict.reason, /identical to t2/)
  assert.match(trials[5].verdict.reason, /guard "guard" failed/)
  assert.match(trials[6].verdict.reason, /candidate run failed/)
  assert.equal(trials[2].measurement, undefined, 'a tampered candidate is never measured')
  assert.equal(trials[8].parent, 't1')
  assert.equal(run.stopReason, 'max_trials')
  assert.equal(run.status, 'finished')
  assert.equal(run.best.trialId, 't9')
  assert.equal(run.best.value, 80)
  assert.equal(run.baselineValue, 100)
  assert.equal(run.confirmation.status, 'confirmed')
  assert.equal(run.spend.agentCalls, trials.length, 'exactly one agent call per trial')
  for (const t of trials) assert.equal(t.schemaVersion, 1)
  assert.match(r.stdout, /Best trial: \*\*t9\*\*/)

  // Brief for t9 included the history and the note mechanism.
  const brief = JSON.parse(readFileSync(join(runFiles(dir, runId).dir, 'logs', 't9-brief.json'), 'utf8')).prompt
  assert.match(brief, /t1 accepted/)
  assert.match(brief, /t3 invalid/)

  // The user's tree, uncommitted work and branches are exactly as before.
  assert.deepEqual({ status: git(dir, 'status', '--porcelain'), head: git(dir, 'rev-parse', 'HEAD'), value: fileHash(dir, 'src/value.txt'), notes: fileHash(dir, 'notes.txt'), branches: git(dir, 'branch') }, before)
  assertClean(dir, runId)

  // Every candidate is kept as a commit.
  for (const t of ['t1', 't2', 't3', 't9']) assert.ok(git(dir, 'rev-parse', `refs/peiraloop/${runId}/${t}`))
  assert.equal(git(dir, 'rev-parse', `refs/peiraloop/${runId}/best`), run.best.commit)

  const rep = peira(dir, ['reproduce', 'best', '--json'])
  assert.equal(rep.code, 0, rep.stderr)
  assert.equal(rep.json().holds, true)
  const rep2 = peira(dir, ['reproduce', 't2', '--json'])
  assert.equal(rep2.json().holds, true, 'a rejected trial is still rejected')
  assert.equal(readJSONL(join(runFiles(dir, runId).dir, 'reproductions.jsonl')).length, 2)

  const ap = peira(dir, ['apply', '--json'])
  assert.equal(ap.code, 0, ap.stderr)
  assert.equal(git(dir, 'rev-parse', `peiraloop/${runId}`), run.best.commit)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), before.head, 'apply does not move HEAD')
  assert.notEqual(peira(dir, ['apply']).code, 0, 'apply refuses an existing branch')
  assertClean(dir, runId)
})

test('a noisy run: interleaved blocks accept a real gain and never accept a no-op', () => {
  const spec = toySpec({ evaluator: { kind: 'noisy', warmup: 1 }, sampling: { looks: [6, 12], alpha: 0.05 }, budget: { maxTrials: 2 } })
  const dir = makeToyRepo({ spec })
  const r = peira(dir, ['run'], { plan: { t1: { set: '50' }, t2: { write: { path: 'src/other.txt', content: 'same speed\n' } } }, env: { TOY_NOISE: '0.02' } })
  assert.equal(r.code, 0, r.stderr)
  const runId = onlyRun(dir)
  const { run, trials, dir: rd } = runFiles(dir, runId)
  assert.equal(trials[0].outcome, 'accepted')
  assert.equal(trials[0].verdict.summary.n, 6, 'a large effect is decided at the first look')
  assert.notEqual(trials[1].outcome, 'accepted')
  const blocks = trials[0].measurement.blocks
  assert.ok(blocks.some(b => b.order[0] === 'a') && blocks.some(b => b.order[0] === 'b') || blocks.length < 4, 'order is randomized')
  assert.ok(blocks.every(b => b.a.ok && b.b.ok && typeof b.diff === 'number'))
  assert.ok(existsSync(join(rd, 'calibration.json')))
  assert.equal(JSON.parse(readFileSync(join(rd, 'calibration.json'), 'utf8')).blocks.length, 12)
  assert.ok(run.calibration.detectableEffect > 0.05)
  assert.equal(run.confirmation.status, 'confirmed')
  assertClean(dir, runId)
})

test('an idea the agent tried and measured worse is recorded as self_rejected, not as no idea', () => {
  const dir = makeToyRepo({ spec: toySpec({ budget: { maxTrials: 3 } }) })
  const plan = {
    // The agent leaves its abandoned change in place; peiraloop must discard it.
    t1: { set: '120', status: 'abandoned', hypothesis: 'cache the parsed value', selfMeasured: { incumbent: 100, candidate: 120 } },
    t2: { status: 'no_idea' },
    t3: { set: '90' },
  }
  const r = peira(dir, ['run'], { plan })
  assert.equal(r.code, 0, r.stderr)
  const runId = onlyRun(dir)
  const { trials, dir: rd } = runFiles(dir, runId)
  assert.deepEqual(trials.map(t => t.outcome), ['self_rejected', 'no_change', 'accepted'])
  const t1 = trials[0]
  assert.match(t1.verdict.reason, /measured it as not better.*unverified/)
  assert.deepEqual(t1.selfMeasured, { incumbent: 100, candidate: 120, verified: false })
  assert.equal(t1.measurement, undefined, 'not measured by peiraloop')
  assert.equal(git(dir, 'rev-parse', `refs/peiraloop/${runId}/t1`), t1.commit, 'the tried change is kept as a commit')
  assert.equal(trials[1].verdict.reason, 'agent had no worthwhile idea')
  assert.equal(trials[2].parent, 'baseline', 'the abandoned change did not leak into the next trial')
  const brief = JSON.parse(readFileSync(join(rd, 'logs', 't2-brief.json'), 'utf8')).prompt
  assert.match(brief, /t1 self_rejected/)
  assert.match(brief, /"abandoned"/)
  assert.match(peira(dir, ['report']).stdout, /self_rejected 1/)
})

test('stop rules: consecutive non-accepts and the time budget', () => {
  const a = makeToyRepo({ spec: toySpec({ budget: { maxConsecutiveNonAccepts: 2 } }) })
  assert.equal(peira(a, ['run']).code, 0)
  const ra = runFiles(a, onlyRun(a))
  assert.equal(ra.run.stopReason, 'no_progress')
  assert.equal(ra.trials.length, 2)
  assert.equal(ra.run.confirmation.status, 'skipped')

  const b = makeToyRepo({ spec: toySpec({ budget: { maxMinutes: 0.2 } }) })
  assert.equal(peira(b, ['run']).code, 0)
  const rb = runFiles(b, onlyRun(b))
  assert.equal(rb.run.stopReason, 'time_budget')
  assert.equal(rb.trials.length, 0, 'no trial starts that cannot finish within the budget')
})

test('an uncommitted evaluator is named as the cause, and a snapshot check works without committing', () => {
  const dir = makeToyRepo({ spec: toySpec({ evaluator: { command: 'node bench/new-bench.js' }, protected: ['bench/**', 'guard.js'] }) })
  writeFiles(dir, { 'bench/new-bench.js': "console.log(JSON.stringify({ metrics: { score: 5, size: 1 } }))\n" })
  const before = { status: git(dir, 'status', '--porcelain'), head: git(dir, 'rev-parse', 'HEAD'), index: readFileSync(join(dir, '.git', 'index')).toString('base64') }

  const c = peira(dir, ['check'])
  assert.equal(c.code, 1)
  assert.match(c.stdout, /error: bench\/new-bench.js is not committed/)
  assert.doesNotMatch(c.stdout, /node_modules/)
  assert.match(c.stdout, /protected pattern "bench\/\*\*" matches no committed file; uncommitted files that match: bench\/new-bench.js/)

  const r = peira(dir, ['run'])
  assert.equal(r.code, 2)
  assert.match(r.stderr, /bench\/new-bench.js is not committed/)

  const s = peira(dir, ['check', '--calibrate', '--include-uncommitted', '--json'])
  assert.equal(s.code, 0, s.stdout)
  const out = s.json()
  assert.equal(out.metrics.score, 5)
  assert.deepEqual(out.snapshot.uncommittedFiles, ['bench/new-bench.js'])
  assert.deepEqual({ status: git(dir, 'status', '--porcelain'), head: git(dir, 'rev-parse', 'HEAD'), index: readFileSync(join(dir, '.git', 'index')).toString('base64') }, before, 'nothing committed, staged or changed')
})

test('a missing ignored file keeps the prepare hint', () => {
  const dir = makeToyRepo({ spec: toySpec({ evaluator: { command: 'node build/bench.js' } }), extra: { '.gitignore': 'build/\n' } })
  writeFiles(dir, { 'build/bench.js': "console.log('{}')\n" })
  const c = peira(dir, ['check'])
  assert.equal(c.code, 1)
  assert.doesNotMatch(c.stdout, /is not committed/)
  assert.match(c.stdout, /evaluator.prepare/)
})

test('a broken evaluator fails check and calibration, and costs no trial', () => {
  const dir = makeToyRepo({ extra: { 'bench.js': "console.log('no json here')\n" } })
  const c = peira(dir, ['check'])
  assert.equal(c.code, 1)
  assert.match(c.stdout, /evaluator parse/)
  const r = peira(dir, ['run'])
  assert.equal(r.code, 1)
  const { run, trials } = runFiles(dir, onlyRun(dir))
  assert.equal(run.status, 'failed')
  assert.equal(run.stopReason, 'calibration_failed')
  assert.equal(trials.length, 0)
  assert.equal(run.spend.agentCalls, 0)
})

test('a "deterministic" evaluator that varies between checkouts is caught at calibration', () => {
  const dir = makeToyRepo({ extra: { 'bench.js': "console.log(JSON.stringify({ metrics: { score: process.cwd().length + (process.cwd().endsWith('a') ? 1 : 0), size: 1 } }))\n" } })
  const r = peira(dir, ['run'])
  assert.equal(r.code, 1)
  assert.match(runFiles(dir, onlyRun(dir)).run.error, /not deterministic: two checkouts/)
})

test('prepare runs in the agent worktree too, so the agent can use dependencies', () => {
  const spec = toySpec({ evaluator: { prepare: 'mkdir -p deps && echo ready > deps/marker' }, budget: { maxTrials: 1 } })
  const dir = makeToyRepo({ spec, extra: { '.gitignore': 'deps/\n' } })
  // The proposer fails unless the ignored file made by prepare exists in its worktree.
  const r = peira(dir, ['run'], { plan: { t1: { requireFile: 'deps/marker', set: '90' } } })
  assert.equal(r.code, 0, r.stderr)
  assert.equal(runFiles(dir, onlyRun(dir)).trials[0].outcome, 'accepted')
  assert.doesNotMatch(r.stderr, /prepare failed in the agent worktree/)
})

test('a baseline that violates a constraint or a failing guard stops before any agent call', () => {
  const dir = makeToyRepo({ spec: toySpec({ constraints: [{ metric: 'size', op: '<', value: 1 }] }) })
  const r = peira(dir, ['run'])
  assert.equal(r.code, 1)
  assert.match(runFiles(dir, onlyRun(dir)).run.error, /baseline already violates/)
})

test('changing the evaluator needs explicit confirmation', () => {
  const dir = makeToyRepo({ spec: toySpec({ budget: { maxTrials: 1 } }) })
  assert.equal(peira(dir, ['run']).code, 0)
  writeFileSync(join(dir, 'bench.js'), readFileSync(join(dir, 'bench.js'), 'utf8') + '// changed\n')
  commitAll(dir, 'change the benchmark')
  const refused = peira(dir, ['run'])
  assert.equal(refused.code, 2)
  assert.match(refused.stderr, /evaluator changed/)
  const ok = peira(dir, ['run', '--new-evaluator'])
  assert.equal(ok.code, 0, ok.stderr)
  const runs = readdirSync(join(dir, '.peiraloop', 'runs')).filter(x => !x.startsWith('.'))
  assert.equal(runs.length, 2)
  const ids = runs.map(id => runFiles(dir, id).run.evaluatorId)
  assert.notEqual(ids[0], ids[1])
})

test('SIGTERM mid-trial, then resume: the trial is recorded as interrupted and the run completes', async () => {
  const dir = makeToyRepo({ spec: toySpec({ budget: { maxTrials: 3 } }) })
  const plan = { t1: { set: '90' }, t2: { sleepMs: 30000, set: '1' }, t3: { set: '80' } }
  const child = peiraAsync(dir, ['run'], { plan })
  let stderr = ''
  child.stderr.on('data', d => { stderr += d })
  const runId = await waitFor(() => onlyRun(dir))
  const files = () => runFiles(dir, runId)
  await waitFor(() => files().trials.length === 1 && existsSync(join(files().dir, 'current.json')))
  const exited = new Promise(r => child.on('exit', code => r(code)))
  child.kill('SIGTERM')
  assert.equal(await exited, 130, stderr)
  assert.equal(files().run.status, 'interrupted')
  assert.ok(!existsSync(join(dir, '.peiraloop', 'runs', '.lock')))

  const r = peira(dir, ['run', '--resume'], { plan })
  assert.equal(r.code, 0, r.stderr)
  const { run, trials } = files()
  assert.deepEqual(trials.map(t => t.outcome), ['accepted', 'interrupted', 'accepted'])
  assert.equal(run.best.trialId, 't3')
  assert.equal(run.sessions.length, 2)
  assert.equal(run.status, 'finished')
  assertClean(dir, runId)
})

test('SIGKILL leaves a stale lock and a dead trial; resume recovers both', async () => {
  const dir = makeToyRepo({ spec: toySpec({ budget: { maxTrials: 2 } }) })
  const plan = { t1: { sleepMs: 2000, set: '90' }, t2: { set: '80' } }
  const child = peiraAsync(dir, ['run'], { plan })
  const runId = await waitFor(() => onlyRun(dir))
  await waitFor(() => existsSync(join(dir, '.peiraloop', 'runs', runId, 'current.json')))
  const exited = new Promise(r => child.on('exit', () => r()))
  child.kill('SIGKILL')
  await exited
  await new Promise(r => setTimeout(r, 2500)) // let the orphaned proposer finish
  assert.ok(existsSync(join(dir, '.peiraloop', 'runs', '.lock')), 'stale lock left behind')
  const s = peira(dir, ['status'])
  assert.match(s.stdout, /not running/)
  const r = peira(dir, ['run', '--resume'], { plan })
  assert.equal(r.code, 0, r.stderr)
  const { trials, run } = runFiles(dir, runId)
  assert.deepEqual(trials.map(t => t.outcome), ['interrupted', 'accepted'])
  assert.equal(run.status, 'finished')
  assertClean(dir, runId)
})

test('a second run on the same repository is refused while one is running', async () => {
  const dir = makeToyRepo({ spec: toySpec({ budget: { maxTrials: 1 } }) })
  const child = peiraAsync(dir, ['run'], { plan: { t1: { sleepMs: 4000, set: '90' } } })
  await waitFor(() => existsSync(join(dir, '.peiraloop', 'runs', '.lock')))
  const second = peira(dir, ['run', '--new-evaluator'])
  assert.equal(second.code, 2)
  assert.match(second.stderr, /already running/)
  await new Promise(r => child.on('exit', r))
})

test('claude adapter: sandboxed settings, measured cost, the cost budget and agent failures', () => {
  const spec = toySpec({
    agent: { adapter: 'claude', model: 'sonnet' },
    budget: { maxCostUsd: 1, maxTrialCostUsd: 0.5, maxTrials: 10 },
  })
  const dir = makeToyRepo({ spec })
  const log = join(tmp(), 'calls.jsonl')
  const r = peira(dir, ['run'], {
    env: {
      PEIRALOOP_CLAUDE_BIN: join(FIXTURES, 'fake-claude.mjs'),
      FAKE_CLAUDE_COST: '0.4', FAKE_CLAUDE_LOG: log,
      FAKE_CLAUDE_PLAN: JSON.stringify({ t1: { set: '90' }, t2: { crash: true }, t3: { subtype: 'error_max_budget_usd', set: '1' } }),
    },
  })
  assert.equal(r.code, 0, r.stderr)
  const { run, trials } = runFiles(dir, onlyRun(dir))
  assert.deepEqual(trials.map(t => t.outcome), ['accepted', 'agent_error', 'agent_error'])
  assert.equal(run.stopReason, 'cost_budget')
  // t1 cost 0.40 (reported), t2 crashed with no result: charged at its cap of 0.50,
  // t3 hit its budget of 0.10 and reported 0.10. Total 1.00 = the budget.
  assert.equal(trials[0].agent.costUsd, 0.4)
  assert.equal(trials[1].agent.costKnown, false)
  assert.equal(trials[1].agent.costUsd, 0.5)
  assert.ok(Math.abs(trials[2].agent.costUsd - 0.1) < 1e-9)
  assert.ok(Math.abs(run.spend.costUsd - 1) < 1e-9)
  assert.equal(run.spend.unknownCostCalls, 1)
  assert.deepEqual(run.spend.tokens, { input: 20, output: 400, cacheRead: 2000, cacheWrite: 100 })

  const calls = readJSONL(log)
  assert.equal(calls.length, 3)
  const c = calls[0]
  for (const flag of ['-p', '--output-format', '--json-schema', '--settings', '--tools', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--max-budget-usd', '--max-turns']) assert.ok(c.args.includes(flag), flag)
  assert.equal(c.args[c.args.indexOf('--model') + 1], 'sonnet')
  assert.equal(c.args[c.args.indexOf('--tools') + 1], 'Bash,Read,Edit,Write,Glob,Grep')
  assert.equal(c.args[c.args.indexOf('--max-budget-usd') + 1], '0.50')
  assert.equal(calls[2].args[calls[2].args.indexOf('--max-budget-usd') + 1], '0.10')
  assert.equal(c.settings.sandbox.enabled, true)
  assert.ok(c.settings.sandbox.filesystem.denyWrite.includes(dir), 'the user repository is write-denied')
  assert.ok(!c.cwd.startsWith(`${dir}/`), 'the agent runs outside the repository')
  assertClean(dir, onlyRun(dir))
})

test('claude adapter: an abandoned idea and its own numbers come through structured output', () => {
  const dir = makeToyRepo({ spec: toySpec({ agent: { adapter: 'claude' }, budget: { maxTrials: 1 } }) })
  const r = peira(dir, ['run'], {
    env: { PEIRALOOP_CLAUDE_BIN: join(FIXTURES, 'fake-claude.mjs'), FAKE_CLAUDE_PLAN: JSON.stringify({ t1: { set: '130', status: 'abandoned', selfMeasured: { incumbent: 100, candidate: 130 } } }) },
  })
  assert.equal(r.code, 0, r.stderr)
  const [t1] = runFiles(dir, onlyRun(dir)).trials
  assert.equal(t1.outcome, 'self_rejected')
  assert.deepEqual(t1.selfMeasured, { incumbent: 100, candidate: 130, verified: false })
})

test('status, report and runs work on a finished run', () => {
  const dir = makeToyRepo({ spec: toySpec({ budget: { maxTrials: 1 } }) })
  peira(dir, ['run'], { plan: { t1: { set: '90' } } })
  const s = peira(dir, ['status', '--json']).json()
  assert.equal(s.status, 'finished')
  assert.equal(s.trials, 1)
  assert.match(peira(dir, ['report']).stdout, /## Trials/)
  assert.match(peira(dir, ['runs']).stdout, /finished/)
})

test('version and help', () => {
  const dir = tmp()
  assert.equal(peira(dir, ['--version']).stdout.trim(), JSON.parse(readFileSync(join(FIXTURES, '..', '..', 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version)
  assert.match(peira(dir, ['help']).stdout, /Usage: peira/)
})

test('init writes a valid template once', () => {
  const dir = tmp()
  git(dir, 'init', '-q')
  assert.equal(peira(dir, ['init', '--metric', 'ms']).code, 0)
  const spec = JSON.parse(readFileSync(join(dir, '.peiraloop', 'spec.json'), 'utf8'))
  assert.equal(spec.objective.metric, 'ms')
  assert.ok(existsSync(join(dir, '.peiraloop', '.gitignore')))
  assert.equal(peira(dir, ['init']).code, 2)
})
