// Run state and evidence under <repo>/.peiraloop/.
//
//   .peiraloop/spec.json                the experiment spec (meant to be committed)
//   .peiraloop/.gitignore               keeps runs/ out of the repository
//   .peiraloop/runs/<runId>/run.json    run state, rewritten atomically
//   .peiraloop/runs/<runId>/trials.jsonl one record per finished trial, append-only
//   .peiraloop/runs/<runId>/current.json the trial in flight, removed when it is recorded
//   .peiraloop/runs/<runId>/logs/       agent results and failure output, redacted
//   .peiraloop/runs/.lock               one running process per repository

import { existsSync, readFileSync, writeFileSync, mkdirSync, openSync, closeSync, unlinkSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import { readJSON, writeJSON, appendJSONL, readJSONL, writeText, redact, git, sha256, matchesAny } from './util.mjs'

export const RECORD_VERSION = 1
export const RUN_ID = /^\d{8}-\d{6}-[0-9a-f]{4}$/

export function stateDir(root) { return join(root, '.peiraloop') }
export function specPath(root) { return join(stateDir(root), 'spec.json') }
export function runsDir(root) { return join(stateDir(root), 'runs') }
export function runDir(root, runId) {
  if (!RUN_ID.test(runId)) throw new Error(`not a run id: ${runId}`)
  return join(runsDir(root), runId)
}

// Run evidence stays out of the repository without adding a visible file: the rule goes to
// .git/info/exclude. `peira init` writes .peiraloop/.gitignore as well, for the user to commit.
export function ensureStateDir(root) {
  mkdirSync(runsDir(root), { recursive: true })
  const exclude = git(['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'], root)
  const rule = '/.peiraloop/runs/'
  const current = existsSync(exclude) ? readFileSync(exclude, 'utf8') : ''
  if (!current.split('\n').includes(rule)) {
    mkdirSync(join(exclude, '..'), { recursive: true })
    writeFileSync(exclude, `${current}${current && !current.endsWith('\n') ? '\n' : ''}# peiraloop run evidence\n${rule}\n`)
  }
}

export function writeGitignore(root) {
  const gi = join(stateDir(root), '.gitignore')
  if (!existsSync(gi)) writeFileSync(gi, '# peiraloop run evidence stays local unless you choose to share it\nruns/\n')
}

export function newRunId(now = new Date()) {
  const p = n => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  return `${stamp}-${sha256(`${stamp}${process.pid}${Math.random()}`).slice(0, 4)}`
}

export function listRuns(root) {
  const dir = runsDir(root)
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter(id => RUN_ID.test(id) && existsSync(join(dir, id, 'run.json'))).sort()
}

export function latestRun(root) {
  const runs = listRuns(root)
  return runs.length ? runs[runs.length - 1] : null
}

export const files = (root, runId) => {
  const d = runDir(root, runId)
  return { dir: d, run: join(d, 'run.json'), trials: join(d, 'trials.jsonl'), current: join(d, 'current.json'), confirmation: join(d, 'confirmation.json'), report: join(d, 'report.md'), logs: join(d, 'logs'), reproductions: join(d, 'reproductions.jsonl') }
}

export function loadRun(root, runId) {
  const f = files(root, runId)
  const run = readJSON(f.run)
  if (!run) throw new Error(`run ${runId} has no readable run.json`)
  return { run, trials: readJSONL(f.trials), current: readJSON(f.current), confirmation: readJSON(f.confirmation), f }
}

export function saveRun(f, run) {
  run.updatedAt = new Date().toISOString()
  writeJSON(f.run, run)
}

export function appendTrial(f, record) {
  appendJSONL(f.trials, redact({ schemaVersion: RECORD_VERSION, ...record }))
}

export function writeLog(f, name, value) {
  const path = join(f.logs, name)
  if (typeof value === 'string') writeText(path, redact(value))
  else writeJSON(path, redact(value))
  return `logs/${name}`
}

// ---------------------------------------------------------------------------
// Lock: one run per repository at a time
// ---------------------------------------------------------------------------

function alive(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

export function lockPath(root) { return join(runsDir(root), '.lock') }

export function readLock(root) {
  const l = readJSON(lockPath(root))
  if (!l) return null
  return { ...l, alive: l.host === os.hostname() && alive(l.pid) }
}

export function acquireLock(root, runId) {
  ensureStateDir(root)
  const p = lockPath(root)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(p, 'wx')
      writeFileSync(fd, JSON.stringify({ pid: process.pid, host: os.hostname(), runId, since: new Date().toISOString() }))
      closeSync(fd)
      return
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      const l = readLock(root)
      if (l && (l.alive || l.host !== os.hostname())) throw new Error(`run ${l.runId} is already running (pid ${l.pid} on ${l.host})`)
      try { unlinkSync(p) } catch {}
    }
  }
  throw new Error('could not take the run lock')
}

export function releaseLock(root) {
  const l = readJSON(lockPath(root))
  if (l && l.pid === process.pid) try { unlinkSync(lockPath(root)) } catch {}
}

// ---------------------------------------------------------------------------
// Environment fingerprint: what could change a measurement besides the code
// ---------------------------------------------------------------------------

const LOCKFILES = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'Cargo.lock', 'go.sum', 'poetry.lock', 'uv.lock', 'Pipfile.lock', 'requirements*.txt', 'Gemfile.lock', 'composer.lock']

export function fingerprint(root, commit) {
  const cpus = os.cpus()
  const lockfiles = {}
  const out = git(['ls-tree', '-r', '--full-tree', commit], root, { trim: false })
  for (const line of out.split('\n')) {
    const m = line.match(/^\d+ blob ([0-9a-f]+)\t(.+)$/)
    if (m && matchesAny(m[2].split('/').pop(), LOCKFILES) && !m[2].includes('node_modules/')) lockfiles[m[2]] = m[1].slice(0, 12)
  }
  const fp = {
    platform: process.platform, release: os.release(), arch: process.arch,
    cpu: cpus[0]?.model || 'unknown', cpus: cpus.length, memGb: Math.round(os.totalmem() / 2 ** 30),
    node: process.version, git: (git(['--version'], root, { allowFail: true }) || '').replace('git version ', ''),
    lockfiles,
  }
  return { ...fp, id: sha256(fp).slice(0, 12) }
}

export function fingerprintDiff(a, b) {
  const keys = ['platform', 'release', 'arch', 'cpu', 'cpus', 'memGb', 'node', 'git']
  const out = keys.filter(k => a?.[k] !== b?.[k]).map(k => `${k}: ${a?.[k]} -> ${b?.[k]}`)
  const la = a?.lockfiles || {}, lb = b?.lockfiles || {}
  for (const k of new Set([...Object.keys(la), ...Object.keys(lb)])) if (la[k] !== lb[k]) out.push(`${k}: ${la[k] ?? 'absent'} -> ${lb[k] ?? 'absent'}`)
  return out
}

export function readSpecFile(root) {
  const p = specPath(root)
  if (!existsSync(p)) return { error: `no spec at ${p}; run \`peira init\` first` }
  try {
    return { spec: JSON.parse(readFileSync(p, 'utf8')) }
  } catch (e) {
    return { error: `${p} is not valid JSON: ${e.message}` }
  }
}
