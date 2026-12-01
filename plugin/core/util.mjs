// Shared helpers. Node.js built-ins only.

import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export function readJSON(path, fallback = null) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}

// Atomic: a crash leaves either the old or the new file, never half of one.
export function writeJSON(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n')
  renameSync(tmp, path)
}

export function writeText(path, text) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}`
  writeFileSync(tmp, text)
  renameSync(tmp, path)
}

export function appendJSONL(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, JSON.stringify(value) + '\n')
}

// A torn last line (crash during append) is skipped, not fatal.
export function readJSONL(path) {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(l => { try { return JSON.parse(l) } catch { return null } })
    .filter(Boolean)
}

export function sha256(value) {
  return createHash('sha256').update(typeof value === 'string' ? value : canonical(value)).digest('hex')
}

// JSON with sorted keys, so equal objects hash equally.
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter(k => value[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

// Commits made by peiraloop never run the user's hooks or signing setup.
export const GIT_IDENTITY = [
  '-c', 'user.name=peiraloop', '-c', 'user.email=peiraloop@localhost',
  '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null',
]

export function git(args, cwd, { allowFail = false, trim = true, input, env } = {}) {
  try {
    const out = execFileSync('git', args, {
      cwd, encoding: 'utf8', input, maxBuffer: 64 << 20, timeout: 120000,
      env: env ? { ...process.env, ...env } : undefined,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    })
    return trim ? out.trim() : out
  } catch (e) {
    if (allowFail) return null
    const msg = (e.stderr || e.message || '').toString().trim()
    throw new Error(`git ${args.join(' ')} failed: ${msg}`)
  }
}

// ---------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------

// Every child runs in its own process group, so cancelling kills the whole tree.
const active = new Set()

export function killAll(signal = 'SIGKILL') {
  for (const pid of active) {
    try { process.kill(-pid, signal) } catch {}
  }
  active.clear()
}

// Runs a program without a shell unless `shell` is set. Never rejects: failures are data.
export function runProcess(file, args, { cwd, env, input, timeoutMs = 0, maxOutput = 1 << 20, shell = false } = {}) {
  return new Promise(resolve => {
    const start = process.hrtime.bigint()
    const [cmd, argv] = shell ? ['/bin/sh', ['-c', file]] : [file, args]
    let child
    try {
      child = spawn(cmd, argv, { cwd, env, detached: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] })
    } catch (e) {
      resolve({ exit: null, signal: null, timedOut: false, stdout: '', stderr: String(e.message), wallMs: 0, spawnError: true })
      return
    }
    active.add(child.pid)
    const out = { stdout: '', stderr: '' }
    const keep = (k, chunk) => {
      out[k] += chunk.toString()
      if (out[k].length > maxOutput) out[k] = out[k].slice(-maxOutput)
    }
    child.stdout.on('data', c => keep('stdout', c))
    child.stderr.on('data', c => keep('stderr', c))
    let timedOut = false
    const timer = timeoutMs > 0 ? setTimeout(() => {
      timedOut = true
      try { process.kill(-child.pid, 'SIGKILL') } catch {}
    }, timeoutMs) : null
    let spawnError = null
    child.on('error', e => { spawnError = e })
    child.on('close', (code, signal) => {
      if (timer) clearTimeout(timer)
      active.delete(child.pid)
      const wallMs = Number(process.hrtime.bigint() - start) / 1e6
      if (spawnError) out.stderr += String(spawnError.message)
      resolve({ exit: code, signal, timedOut, stdout: out.stdout, stderr: out.stderr, wallMs, spawnError: Boolean(spawnError) })
    })
    if (input !== undefined) {
      child.stdin.on('error', () => {})
      child.stdin.end(input)
    }
  })
}

// ---------------------------------------------------------------------------
// Paths: a small glob matcher (**, *, ?) for repository-relative paths
// ---------------------------------------------------------------------------

const globCache = new Map()

export function globToRegExp(pattern) {
  if (globCache.has(pattern)) return globCache.get(pattern)
  let p = pattern.replace(/^\.\//, '')
  const dirOnly = p.endsWith('/')
  if (dirOnly) p = p.slice(0, -1)
  let re = ''
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '*' && p[i + 1] === '*') {
      if (p[i + 2] === '/') { re += '(?:.*/)?'; i += 2 } else { re += '.*'; i += 1 }
    } else if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  // A pattern also matches everything below it, so "src" and "src/" cover "src/a.js".
  const out = new RegExp(`^${re}(?:/.*)?$`)
  globCache.set(pattern, out)
  return out
}

export function matchesAny(path, patterns) {
  return patterns.some(p => globToRegExp(p).test(path))
}

// ---------------------------------------------------------------------------
// Seeded randomness, so measurement orders are reproducible from the record
// ---------------------------------------------------------------------------

export function rng(seedText) {
  let h = 2166136261
  for (const ch of seedText) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  let s = h >>> 0 || 1
  return () => {
    s ^= s << 13; s >>>= 0
    s ^= s >> 17
    s ^= s << 5; s >>>= 0
    return s / 4294967296
  }
}

// ---------------------------------------------------------------------------
// Secret redaction for everything written to logs (adapted from areteloop)
// ---------------------------------------------------------------------------

const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED PRIVATE KEY]'],
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g, '[REDACTED]'],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, '[REDACTED]'],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, '[REDACTED]'],
  [/\bnpm_[A-Za-z0-9]{30,}/g, '[REDACTED]'],
  [/\bhf_[A-Za-z0-9]{30,}/g, '[REDACTED]'],
  [/(\bBasic\s+)[A-Za-z0-9+/=]{12,}/g, '$1[REDACTED]'],
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/g, '[REDACTED]'],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, '[REDACTED]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '[REDACTED]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED]'],
  [/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, '[REDACTED]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, '[REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED JWT]'],
  [/(\bBearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, '$1[REDACTED]'],
  [/(\b[A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret)[A-Za-z0-9_-]*["']?\s*[:=]\s*["']?)[^\s"',;}]{6,}/gi, '$1[REDACTED]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, '$1[REDACTED]@'],
]

export function redact(value) {
  if (typeof value === 'string') {
    let s = value
    for (const [re, rep] of SECRET_PATTERNS) s = s.replace(re, rep)
    return s
  }
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) out[k] = redact(v)
    return out
  }
  return value
}

export function tail(text, n = 4000) {
  if (!text) return ''
  return text.length > n ? `[...${text.length - n} chars omitted]\n${text.slice(-n)}` : text
}
