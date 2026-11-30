// Test helpers: throwaway git repositories and a way to run the real CLI against them.
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
export const CLI = join(ROOT, 'plugin', 'core', 'cli.mjs')
export const FIXTURES = join(ROOT, 'tests', 'fixtures')

export function tmp(prefix = 'peira-test-') {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)))
}

export function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

export function writeFiles(dir, files) {
  for (const [p, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true })
    writeFileSync(join(dir, p), typeof content === 'string' ? content : JSON.stringify(content, null, 2))
  }
}

export function commitAll(dir, message = 'commit') {
  git(dir, 'add', '-A')
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message)
}

// A toy project. The metric is the number in src/value.txt, optionally with multiplicative noise.
// The guard fails when src/value.txt contains BREAK.
export const BENCH = `import { readFileSync } from 'node:fs'
const v = Number(readFileSync('src/value.txt', 'utf8').trim())
const noise = Number(process.env.TOY_NOISE || 0)
let g = 0
if (noise) { const u = Math.random() || 1e-9, w = Math.random(); g = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * w) }
console.log('some log line')
console.log(JSON.stringify({ metrics: { score: v * (1 + noise * g), size: 3 } }))
`

export function toySpec(overrides = {}) {
  const base = {
    specVersion: 1,
    objective: { metric: 'score', direction: 'minimize', minEffect: { relative: 0.05 } },
    evaluator: { command: 'node bench.js', kind: 'deterministic', timeoutSec: 30, warmup: 0 },
    guards: [{ name: 'guard', command: 'node guard.js' }],
    constraints: [{ metric: 'size', op: '<=', value: 10 }],
    scope: ['src/**'],
    protected: ['bench.js', 'guard.js'],
    budget: { maxTrials: 20, maxMinutes: 30, maxCostUsd: 5, maxTrialCostUsd: 1, maxConsecutiveNonAccepts: 20 },
    agent: { adapter: 'command', command: `node ${join(FIXTURES, 'proposer.mjs')}` },
  }
  return deepMerge(base, overrides)
}

function deepMerge(a, b) {
  if (Array.isArray(b) || typeof b !== 'object' || b === null) return b
  const out = { ...a }
  for (const [k, v] of Object.entries(b)) out[k] = k in a && typeof a[k] === 'object' && !Array.isArray(a[k]) && a[k] !== null ? deepMerge(a[k], v) : v
  return out
}

export function makeToyRepo({ spec = toySpec(), value = '100', extra = {} } = {}) {
  const dir = tmp()
  git(dir, 'init', '-q')
  writeFiles(dir, {
    'bench.js': BENCH,
    'guard.js': "import { readFileSync } from 'node:fs'\nif (readFileSync('src/value.txt', 'utf8').includes('BREAK')) { console.error('broken'); process.exit(1) }\n",
    'package.json': '{ "type": "module" }\n',
    'src/value.txt': `${value}\n`,
    'README.md': '# toy\n',
    '.peiraloop/spec.json': spec,
    ...extra,
  })
  commitAll(dir, 'toy')
  return dir
}

// Run the real CLI. plan maps trial ids to proposer actions (see fixtures/proposer.mjs).
export function peira(dir, args, { plan = {}, env = {}, workdir } = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir, encoding: 'utf8', timeout: 240000,
    env: { ...process.env, PEIRALOOP_WORKDIR: workdir || join(dir, '..', `${dir.split('/').pop()}-work`), PROPOSER_PLAN: JSON.stringify(plan), ...env },
  })
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json: () => JSON.parse(r.stdout) }
}

export function peiraAsync(dir, args, { plan = {}, env = {} } = {}) {
  return spawn(process.execPath, [CLI, ...args], {
    cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PEIRALOOP_WORKDIR: join(dir, '..', `${dir.split('/').pop()}-work`), PROPOSER_PLAN: JSON.stringify(plan), ...env },
  })
}

export function readJSONL(path) {
  try { return readFileSync(path, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) } catch { return [] }
}

export function onlyRun(dir) {
  const runs = git(dir, 'for-each-ref', '--format=%(refname)', 'refs/peiraloop').split('\n').filter(Boolean).map(r => r.split('/')[2])
  return [...new Set(runs)].sort().pop()
}

export function runFiles(dir, runId) {
  const d = join(dir, '.peiraloop', 'runs', runId)
  return { run: JSON.parse(readFileSync(join(d, 'run.json'), 'utf8')), trials: readJSONL(join(d, 'trials.jsonl')), dir: d }
}

export async function waitFor(fn, { timeoutMs = 60000, everyMs = 100 } = {}) {
  const end = Date.now() + timeoutMs
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise(r => setTimeout(r, everyMs))
  }
}
