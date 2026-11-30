import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateSpec, withDefaults, evaluatorId, template } from '../plugin/core/spec.mjs'
import { globToRegExp, matchesAny, redact, canonical } from '../plugin/core/util.mjs'
import { agentSettings } from '../plugin/core/adapters/claude.mjs'
import { admit } from '../plugin/core/workspace.mjs'
import { toySpec } from './helpers.mjs'

test('the template and the toy spec are valid', () => {
  assert.deepEqual(validateSpec(template()), [])
  assert.deepEqual(validateSpec(toySpec()), [])
})

test('validation reports each problem', () => {
  const bad = {
    objective: { metric: '', direction: 'smaller', minEffect: { relative: 0.05, absolute: 1 } },
    evaluator: { command: '', kind: 'random', warmup: -1, extra: true },
    scope: [],
    protected: ['/etc/passwd', '../x'],
    budget: { maxTrials: 0, maxMinutes: -1 },
    sampling: { looks: [12, 6], alpha: 0.9 },
    agent: { adapter: 'command' },
    surprise: 1,
  }
  const errors = validateSpec(bad).join('\n')
  for (const fragment of [
    'unknown key "surprise"', 'objective.metric', 'objective.direction', 'objective.minEffect', 'evaluator: unknown key "extra"',
    'evaluator.command', 'evaluator.kind', 'evaluator.warmup', 'scope must be', '"/etc/passwd"', '"../x"', 'budget.maxTrials',
    'budget.maxMinutes', 'sampling.looks', 'sampling.alpha', 'agent.command is required',
  ]) assert.ok(errors.includes(fragment), `missing: ${fragment}\n${errors}`)
})

test('defaults fill in and confirmBlocks follows the kind', () => {
  const s = withDefaults(toySpec())
  assert.equal(s.sampling.confirmBlocks, 1)
  const n = withDefaults(toySpec({ evaluator: { kind: 'noisy' } }))
  assert.equal(n.sampling.confirmBlocks, 24)
})

test('evaluator id depends on what defines "better" and nothing else', () => {
  const s = withDefaults(toySpec())
  const files = [{ path: 'bench.js', blob: 'aaa' }]
  const id = evaluatorId(s, files)
  assert.equal(evaluatorId(withDefaults(toySpec({ budget: { maxTrials: 3 } })), files), id)
  assert.equal(evaluatorId(withDefaults(toySpec({ agent: { model: 'opus' } })), files), id)
  assert.notEqual(evaluatorId(s, [{ path: 'bench.js', blob: 'bbb' }]), id)
  assert.notEqual(evaluatorId(withDefaults(toySpec({ evaluator: { command: 'node bench.js --fast' } })), files), id)
  assert.notEqual(evaluatorId(withDefaults(toySpec({ objective: { minEffect: { relative: 0.01 } } })), files), id)
  assert.notEqual(evaluatorId(withDefaults(toySpec({ constraints: [] })), files), id)
})

test('glob matching', () => {
  assert.ok(matchesAny('src/a.js', ['src/**']))
  assert.ok(matchesAny('src/deep/a.js', ['src/**']))
  assert.ok(matchesAny('src/a.js', ['src']))
  assert.ok(matchesAny('src/a.js', ['src/']))
  assert.ok(!matchesAny('srcx/a.js', ['src']))
  assert.ok(matchesAny('a/b/c.test.js', ['**/*.test.js']))
  assert.ok(matchesAny('c.test.js', ['**/*.test.js']))
  assert.ok(!matchesAny('src/a.js', ['*.js']))
  assert.ok(matchesAny('bench.js', ['./bench.js']))
  assert.ok(globToRegExp('a?c').test('abc'))
  assert.ok(!globToRegExp('a.c').test('abc'))
})

test('admission: protected wins over scope, then scope, then duplicates', () => {
  const s = withDefaults(toySpec({ scope: ['src/**', 'bench.js'] }))
  const seen = new Map([['tree0', 'baseline']])
  assert.equal(admit(s, [], 't', seen).outcome, 'invalid')
  assert.match(admit(s, [{ status: 'M', path: 'bench.js' }], 't', seen).reason, /protected/)
  assert.match(admit(s, [{ status: 'A', path: '.peiraloop/spec.json' }], 't', seen).reason, /protected/)
  assert.match(admit(s, [{ status: 'M', path: 'CLAUDE.md' }], 't', seen).reason, /protected/)
  assert.match(admit(s, [{ status: 'M', path: 'README.md' }], 't', seen).reason, /outside scope/)
  assert.equal(admit(s, [{ status: 'M', path: 'src/a' }], 'tree0', seen).outcome, 'duplicate')
  assert.deepEqual(admit(s, [{ status: 'M', path: 'src/a' }], 'tree1', seen), { ok: true })
})

test('agent settings sandbox the session away from the repository and measurement checkouts', () => {
  const s = withDefaults(toySpec({ agent: { allowedDomains: ['registry.npmjs.org'] } }))
  const st = agentSettings({ spec: s, mainRoot: '/repo', worktree: '/w/agent', deniedDirs: ['/w/slot-a', '/w/slot-b'] })
  assert.equal(st.sandbox.enabled, true)
  assert.equal(st.sandbox.allowUnsandboxedCommands, false)
  assert.equal(st.sandbox.failIfUnavailable, true)
  for (const p of ['/repo', '/w/slot-a', '/w/slot-b', '/w/agent/bench.js', '/w/agent/.peiraloop/**']) assert.ok(st.sandbox.filesystem.denyWrite.includes(p), p)
  assert.deepEqual(st.sandbox.network.allowedDomains, ['registry.npmjs.org'])
  assert.ok(st.permissions.allow.includes('Edit(./**)'))
  assert.ok(!st.permissions.allow.includes('Edit'))
  for (const p of ['Edit(//repo/**)', 'Edit(//w/slot-a/**)', 'Edit(//w/agent/bench.js)']) assert.ok(st.permissions.deny.includes(p), p)
})

test('redaction and canonical JSON', () => {
  assert.equal(redact('key sk-ant-abcdefghijklmnop'), 'key [REDACTED]')
  assert.equal(redact({ a: ['password=hunter22'] }).a[0], 'password=[REDACTED]')
  assert.equal(canonical({ b: 1, a: [2, { d: 3, c: 4 }] }), canonical({ a: [2, { c: 4, d: 3 }], b: 1 }))
})
