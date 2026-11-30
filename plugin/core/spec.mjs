// The experiment specification: defaults, validation and the evaluator identity.

import { sha256, git, matchesAny } from './util.mjs'

export const SPEC_VERSION = 1
export const KINDS = ['deterministic', 'noisy']
export const DIRECTIONS = ['minimize', 'maximize']
export const OPS = ['<', '<=', '>', '>=', '==', '!=']
export const ADAPTERS = ['claude', 'command']
export const BUILTIN_METRICS = ['wall_ms']

// Paths no candidate may change, whatever the spec says.
export const ALWAYS_PROTECTED = ['.peiraloop/**', '.claude/**', '.mcp.json', '.gitmodules', 'CLAUDE.md', 'AGENTS.md']

export const DEFAULTS = {
  specVersion: SPEC_VERSION,
  evaluator: { kind: 'noisy', timeoutSec: 600, warmup: 1, prepare: null, prepareTimeoutSec: 1800, env: {} },
  guards: [],
  constraints: [],
  protected: [],
  budget: { maxTrials: 10, maxMinutes: 60, maxCostUsd: 5, maxTrialCostUsd: 1, maxConsecutiveNonAccepts: 5 },
  sampling: { looks: [6, 12, 24], alpha: 0.05, futility: 0.1, confirmBlocks: null },
  agent: { adapter: 'claude', model: null, effort: null, maxTurns: 60, timeoutMin: 30, allowedDomains: [], instructions: '', command: null },
}

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v) }

export function withDefaults(spec) {
  const s = structuredClone(spec)
  s.evaluator = { ...DEFAULTS.evaluator, ...(s.evaluator || {}) }
  s.budget = { ...DEFAULTS.budget, ...(s.budget || {}) }
  s.sampling = { ...DEFAULTS.sampling, ...(s.sampling || {}) }
  s.agent = { ...DEFAULTS.agent, ...(s.agent || {}) }
  for (const k of ['guards', 'constraints', 'protected']) s[k] = s[k] ?? DEFAULTS[k]
  s.specVersion = s.specVersion ?? SPEC_VERSION
  if (s.sampling.confirmBlocks == null) s.sampling.confirmBlocks = s.evaluator.kind === 'noisy' ? Math.max(...s.sampling.looks) : 1
  return s
}

const KNOWN = {
  top: ['specVersion', 'name', 'description', 'objective', 'evaluator', 'guards', 'constraints', 'scope', 'protected', 'budget', 'sampling', 'agent'],
  objective: ['metric', 'direction', 'minEffect'],
  evaluator: ['command', 'kind', 'timeoutSec', 'warmup', 'prepare', 'prepareTimeoutSec', 'env'],
  budget: Object.keys(DEFAULTS.budget),
  sampling: Object.keys(DEFAULTS.sampling),
  agent: Object.keys(DEFAULTS.agent),
}

function unknownKeys(obj, allowed, where, errors) {
  for (const k of Object.keys(obj || {})) if (!allowed.includes(k)) errors.push(`${where}: unknown key "${k}"`)
}

const posInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max
const posNum = v => typeof v === 'number' && Number.isFinite(v) && v > 0
const strList = v => Array.isArray(v) && v.every(x => typeof x === 'string' && x.length > 0)

// Returns a list of problems; an empty list means the spec is usable.
export function validateSpec(raw) {
  const errors = []
  if (!isObj(raw)) return ['spec must be a JSON object']
  unknownKeys(raw, KNOWN.top, 'spec', errors)
  if (raw.specVersion !== undefined && raw.specVersion !== SPEC_VERSION) errors.push(`specVersion must be ${SPEC_VERSION}`)
  const s = withDefaults(raw)

  const o = s.objective
  if (!isObj(o)) errors.push('objective is required')
  else {
    unknownKeys(o, KNOWN.objective, 'objective', errors)
    if (typeof o.metric !== 'string' || !o.metric) errors.push('objective.metric must name a metric')
    if (!DIRECTIONS.includes(o.direction)) errors.push(`objective.direction must be ${DIRECTIONS.join(' or ')}`)
    const m = o.minEffect
    if (!isObj(m) || Object.keys(m).length !== 1 || !('relative' in m || 'absolute' in m)) {
      errors.push('objective.minEffect must be {"relative": r} or {"absolute": a}')
    } else if ('relative' in m && !(typeof m.relative === 'number' && m.relative >= 0 && m.relative < 10)) {
      errors.push('objective.minEffect.relative must be a number from 0 (any improvement) up to 10')
    } else if ('absolute' in m && !(typeof m.absolute === 'number' && m.absolute >= 0)) {
      errors.push('objective.minEffect.absolute must be a number of at least 0')
    }
  }

  const e = s.evaluator
  unknownKeys(raw.evaluator, KNOWN.evaluator, 'evaluator', errors)
  if (typeof e.command !== 'string' || !e.command.trim()) errors.push('evaluator.command is required')
  if (!KINDS.includes(e.kind)) errors.push(`evaluator.kind must be ${KINDS.join(' or ')}`)
  if (!posNum(e.timeoutSec)) errors.push('evaluator.timeoutSec must be a positive number')
  if (!posNum(e.prepareTimeoutSec)) errors.push('evaluator.prepareTimeoutSec must be a positive number')
  if (!posInt(e.warmup, 0, 100)) errors.push('evaluator.warmup must be an integer from 0 to 100')
  if (e.prepare !== null && (typeof e.prepare !== 'string' || !e.prepare.trim())) errors.push('evaluator.prepare must be a command or null')
  if (!isObj(e.env) || !Object.values(e.env).every(v => typeof v === 'string')) errors.push('evaluator.env must map names to strings')

  if (!Array.isArray(s.guards)) errors.push('guards must be a list')
  else s.guards.forEach((g, i) => {
    if (!isObj(g) || typeof g.command !== 'string' || !g.command.trim()) errors.push(`guards[${i}].command is required`)
    else {
      unknownKeys(g, ['name', 'command', 'timeoutSec'], `guards[${i}]`, errors)
      if (g.timeoutSec !== undefined && !posNum(g.timeoutSec)) errors.push(`guards[${i}].timeoutSec must be a positive number`)
    }
  })

  if (!Array.isArray(s.constraints)) errors.push('constraints must be a list')
  else s.constraints.forEach((c, i) => {
    if (!isObj(c)) { errors.push(`constraints[${i}] must be an object`); return }
    unknownKeys(c, ['metric', 'op', 'value'], `constraints[${i}]`, errors)
    if (typeof c.metric !== 'string' || !c.metric) errors.push(`constraints[${i}].metric is required`)
    if (!OPS.includes(c.op)) errors.push(`constraints[${i}].op must be one of ${OPS.join(' ')}`)
    if (typeof c.value !== 'number' || !Number.isFinite(c.value)) errors.push(`constraints[${i}].value must be a number`)
  })

  if (!strList(s.scope) || !s.scope.length) errors.push('scope must be a non-empty list of path patterns the agent may change')
  if (!strList(s.protected)) errors.push('protected must be a list of path patterns')
  for (const p of [...(s.scope || []), ...(s.protected || [])]) {
    if (typeof p === 'string' && (p.startsWith('/') || p.split('/').includes('..'))) errors.push(`path pattern "${p}" must be relative to the repository root`)
  }

  const b = s.budget
  unknownKeys(raw.budget, KNOWN.budget, 'budget', errors)
  if (!posInt(b.maxTrials, 1, 10000)) errors.push('budget.maxTrials must be an integer from 1 to 10000')
  if (!posNum(b.maxMinutes)) errors.push('budget.maxMinutes must be a positive number')
  if (!posNum(b.maxCostUsd)) errors.push('budget.maxCostUsd must be a positive number')
  if (!posNum(b.maxTrialCostUsd)) errors.push('budget.maxTrialCostUsd must be a positive number')
  if (!posInt(b.maxConsecutiveNonAccepts, 1, 10000)) errors.push('budget.maxConsecutiveNonAccepts must be a positive integer')

  const sm = s.sampling
  unknownKeys(raw.sampling, KNOWN.sampling, 'sampling', errors)
  if (!Array.isArray(sm.looks) || !sm.looks.length || sm.looks.length > 10 || !sm.looks.every((n, i) => posInt(n, 3, 10000) && (i === 0 || n > sm.looks[i - 1]))) {
    errors.push('sampling.looks must be 1 to 10 increasing block counts, each at least 3')
  }
  if (!(typeof sm.alpha === 'number' && sm.alpha > 0 && sm.alpha < 0.5)) errors.push('sampling.alpha must be between 0 and 0.5')
  if (!(typeof sm.futility === 'number' && sm.futility >= 0 && sm.futility < 1)) errors.push('sampling.futility must be from 0 to 1')
  if (!posInt(sm.confirmBlocks, 1, 10000)) errors.push('sampling.confirmBlocks must be a positive integer')

  const a = s.agent
  unknownKeys(raw.agent, KNOWN.agent, 'agent', errors)
  if (!ADAPTERS.includes(a.adapter)) errors.push(`agent.adapter must be one of ${ADAPTERS.join(', ')}`)
  if (a.adapter === 'command' && (typeof a.command !== 'string' || !a.command.trim())) errors.push('agent.command is required for the command adapter')
  if (a.model !== null && !(typeof a.model === 'string' && /^[A-Za-z0-9][A-Za-z0-9._\-[\]]{0,80}$/.test(a.model))) errors.push('agent.model is not a valid model name')
  if (a.effort !== null && !['low', 'medium', 'high', 'xhigh', 'max'].includes(a.effort)) errors.push('agent.effort must be low, medium, high, xhigh, max or null')
  if (!posInt(a.maxTurns, 1, 1000)) errors.push('agent.maxTurns must be an integer from 1 to 1000')
  if (!posNum(a.timeoutMin)) errors.push('agent.timeoutMin must be a positive number')
  if (!strList(a.allowedDomains)) errors.push('agent.allowedDomains must be a list of host names')
  if (typeof a.instructions !== 'string') errors.push('agent.instructions must be text')

  return errors
}

export function protectedPatterns(spec) {
  return [...ALWAYS_PROTECTED, ...spec.protected]
}

// Tracked files under the protected patterns, with their blob hashes, at a commit.
export function protectedFiles(root, commit, spec) {
  const out = git(['ls-tree', '-r', '--full-tree', commit], root, { trim: false })
  const patterns = protectedPatterns(spec)
  const files = []
  for (const line of out.split('\n')) {
    const m = line.match(/^\d+ blob ([0-9a-f]+)\t(.+)$/)
    if (m && matchesAny(m[2], patterns)) files.push({ path: m[2], blob: m[1] })
  }
  return files
}

// Everything that defines what "better" means. Two runs are comparable only if this matches.
export function evaluatorId(spec, protectedList) {
  return sha256({
    objective: spec.objective,
    evaluator: { command: spec.evaluator.command, kind: spec.evaluator.kind, prepare: spec.evaluator.prepare, warmup: spec.evaluator.warmup, env: spec.evaluator.env },
    guards: spec.guards.map(g => g.command),
    constraints: spec.constraints,
    sampling: { looks: spec.sampling.looks, alpha: spec.sampling.alpha, futility: spec.sampling.futility },
    protected: protectedList.map(f => `${f.path}:${f.blob}`).sort(),
  }).slice(0, 16)
}

export function template({ metric = 'ms', direction = 'minimize', command = 'node bench.js' } = {}) {
  return {
    specVersion: SPEC_VERSION,
    name: 'my-experiment',
    objective: { metric, direction, minEffect: { relative: 0.05 } },
    evaluator: { command, kind: 'noisy', timeoutSec: 600, warmup: 1, prepare: null },
    guards: [],
    constraints: [],
    scope: ['src/**'],
    protected: ['bench/**', 'test/**'],
    budget: { ...DEFAULTS.budget },
    sampling: { looks: [...DEFAULTS.sampling.looks], alpha: DEFAULTS.sampling.alpha },
    agent: { adapter: 'claude', model: null, instructions: '' },
  }
}
