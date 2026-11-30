// Running the evaluator and comparing two checkouts.
//
// The evaluator prints one JSON object as its last line of stdout: {"metrics": {"name": number}}.
// The core adds wall_ms, timed from outside the process, so at least one metric does not depend
// on anything the measured code can print.

import { runProcess, tail, rng } from './util.mjs'
import { improvement, threshold, decideLook, median, summarize, toUserScale, lookPlan } from './stats.mjs'

export function parseMetrics(stdout) {
  const lines = stdout.split('\n').map(l => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]
    if (!l.startsWith('{')) continue
    let obj
    try { obj = JSON.parse(l) } catch { continue }
    if (!obj || typeof obj.metrics !== 'object' || Array.isArray(obj.metrics) || obj.metrics === null) continue
    const metrics = {}
    for (const [k, v] of Object.entries(obj.metrics)) {
      if (typeof v === 'number' && Number.isFinite(v)) metrics[k] = v
    }
    return metrics
  }
  return null
}

function env(spec) {
  return { ...process.env, ...spec.evaluator.env, PEIRALOOP: '1' }
}

// One shell command in a checkout. kind: 'evaluator' | 'guard' | 'prepare'
export async function runShell(command, cwd, spec, timeoutSec) {
  const r = await runProcess(command, [], { cwd, env: env(spec), timeoutMs: timeoutSec * 1000, shell: true })
  return {
    ok: !r.timedOut && r.exit === 0 && !r.spawnError,
    exit: r.exit, signal: r.signal, timedOut: r.timedOut, wallMs: Math.round(r.wallMs * 1000) / 1000,
    stdout: r.stdout, stderr: r.stderr,
  }
}

export async function evaluateOnce(spec, cwd) {
  const r = await runShell(spec.evaluator.command, cwd, spec, spec.evaluator.timeoutSec)
  const base = { wallMs: r.wallMs, exit: r.exit }
  if (r.timedOut) return { ...base, ok: false, error: 'timeout', detail: `timed out after ${spec.evaluator.timeoutSec}s`, log: tail(r.stderr || r.stdout) }
  if (r.exit !== 0) return { ...base, ok: false, error: 'exit', detail: `exited with ${r.exit ?? r.signal}`, log: tail(r.stderr || r.stdout) }
  const metrics = parseMetrics(r.stdout)
  if (!metrics) return { ...base, ok: false, error: 'parse', detail: 'no {"metrics": {...}} JSON line on stdout', log: tail(r.stdout) }
  metrics.wall_ms = r.wallMs
  if (!(spec.objective.metric in metrics)) return { ...base, ok: false, error: 'missing_metric', detail: `metric "${spec.objective.metric}" missing from output`, metrics, log: tail(r.stdout) }
  return { ...base, ok: true, metrics }
}

export function checkConstraints(spec, runs) {
  return spec.constraints.map(c => {
    const values = runs.map(r => r.metrics?.[c.metric]).filter(v => typeof v === 'number')
    if (!values.length) return { ...c, observed: null, ok: false, detail: 'metric missing' }
    const observed = median(values)
    const ok = { '<': observed < c.value, '<=': observed <= c.value, '>': observed > c.value, '>=': observed >= c.value, '==': observed === c.value, '!=': observed !== c.value }[c.op]
    return { ...c, observed, ok }
  })
}

export async function runGuards(spec, cwd) {
  const results = []
  for (const g of spec.guards) {
    const r = await runShell(g.command, cwd, spec, g.timeoutSec ?? spec.evaluator.timeoutSec)
    results.push({ name: g.name ?? g.command, command: g.command, ok: r.ok, exit: r.exit, timedOut: r.timedOut, wallMs: r.wallMs, log: r.ok ? undefined : tail(r.stderr || r.stdout, 2000) })
    if (!r.ok) break
  }
  return results
}

// Compare two checkouts. `a` is the incumbent, `b` the candidate.
// Returns { status, decision?, blocks, looks, summary, constraints, reason }
//   status 'decided'          decision accept | reject | inconclusive
//   status 'candidate_failed' the candidate crashed or produced no metric while the incumbent worked
//   status 'evaluator_error'  the incumbent failed too, or the evaluator is not deterministic
//   status 'budget_cut'       time ran out between blocks
export async function compare(spec, { a, b, seed, keepGoing = () => true, fixedBlocks = null, onBlock = () => {} }) {
  const { mode, delta } = threshold(spec.objective.minEffect)
  const opt = { direction: spec.objective.direction, mode }
  const metric = spec.objective.metric
  const blocks = []
  const warmup = []
  const runsOf = side => blocks.flatMap(bl => bl[side] ? [bl[side]] : [])

  const failure = (side, r) => side === 'a'
    ? { status: 'evaluator_error', reason: `incumbent run failed: ${r.detail}`, log: r.log }
    : { status: 'candidate_failed', reason: `candidate run failed: ${r.detail}`, log: r.log }

  // A metric that cannot be put on the relative scale is an evaluator problem, not a verdict.
  const scaleError = (ra, rb) => Number.isNaN(improvement(ra.metrics[metric], rb.metrics[metric], opt))
    ? { status: 'evaluator_error', reason: `metric "${metric}" must be positive for a relative minEffect (got ${ra.metrics[metric]} and ${rb.metrics[metric]})` }
    : null

  if (spec.evaluator.kind === 'deterministic') {
    const ra = await evaluateOnce(spec, a)
    if (!ra.ok) return { ...failure('a', ra), blocks, warmup }
    const rb1 = await evaluateOnce(spec, b)
    if (!rb1.ok) return { ...failure('b', rb1), blocks: [{ i: 0, order: ['a', 'b'], a: slim(ra), b: slim(rb1) }], warmup }
    const rb2 = await evaluateOnce(spec, b)
    blocks.push({ i: 0, order: ['a', 'b', 'b'], a: slim(ra), b: slim(rb1), bRepeat: slim(rb2) })
    if (!rb2.ok) return { ...failure('b', rb2), blocks, warmup }
    if (rb1.metrics[metric] !== rb2.metrics[metric]) {
      return { status: 'evaluator_error', reason: `evaluator is not deterministic: the same candidate gave ${rb1.metrics[metric]} then ${rb2.metrics[metric]}; set evaluator.kind to "noisy"`, blocks, warmup }
    }
    const se = scaleError(ra, rb1)
    if (se) return { ...se, blocks, warmup }
    const d = improvement(ra.metrics[metric], rb1.metrics[metric], opt)
    const decision = d > 0 && d >= delta ? 'accept' : 'reject'
    const summary = { n: 1, estimate: d, ci: [d, d], effect: toUserScale(d, mode), effectCi: [toUserScale(d, mode), toUserScale(d, mode)], incumbent: ra.metrics[metric], candidate: rb1.metrics[metric] }
    return { status: 'decided', decision, blocks, warmup, looks: [], summary, constraints: checkConstraints(spec, [rb1, rb2]) }
  }

  // Noisy: warm up both sides, then interleaved blocks in random order.
  for (let w = 0; w < spec.evaluator.warmup; w++) {
    for (const side of ['a', 'b']) {
      const r = await evaluateOnce(spec, side === 'a' ? a : b)
      warmup.push({ side, ok: r.ok, wallMs: r.wallMs })
      if (!r.ok) return { ...failure(side, r), blocks, warmup }
    }
  }

  const { looks, alphaLook, futilityLook } = lookPlan(spec.sampling, fixedBlocks)
  const random = rng(seed)
  const lookResults = []
  const diffs = []
  for (let i = 0; i < looks[looks.length - 1]; i++) {
    if (!keepGoing()) {
      return { status: 'budget_cut', reason: 'budget ran out during measurement', blocks, warmup, looks: lookResults }
    }
    const order = random() < 0.5 ? ['a', 'b'] : ['b', 'a']
    const block = { i, order }
    for (const side of order) {
      const r = await evaluateOnce(spec, side === 'a' ? a : b)
      block[side] = slim(r)
      if (!r.ok) {
        blocks.push(block)
        return { ...failure(side, r), blocks, warmup, looks: lookResults }
      }
    }
    const se = scaleError(block.a, block.b)
    if (se) { blocks.push(block); return { ...se, blocks, warmup, looks: lookResults } }
    block.diff = improvement(block.a.metrics[metric], block.b.metrics[metric], opt)
    diffs.push(block.diff)
    blocks.push(block)
    onBlock(block)
    const lookIndex = looks.indexOf(diffs.length)
    if (lookIndex >= 0) {
      const last = lookIndex === looks.length - 1
      const look = decideLook(diffs, { delta, alphaLook, futilityLook, last })
      lookResults.push({ n: look.n, decision: look.decision, estimate: look.estimate, lower: look.lower, upper: look.upper })
      if (look.decision !== 'continue') {
        const s = summarize(diffs)
        const summary = {
          n: s.n, estimate: s.estimate, ci: s.ci,
          effect: toUserScale(s.estimate, mode), effectCi: s.ci.map(x => toUserScale(x, mode)),
          incumbent: median(runsOf('a').map(r => r.metrics[metric])),
          candidate: median(runsOf('b').map(r => r.metrics[metric])),
        }
        return { status: 'decided', decision: look.decision, blocks, warmup, looks: lookResults, summary, constraints: checkConstraints(spec, runsOf('b')) }
      }
    }
  }
  throw new Error('unreachable: the last look always decides')
}

// What is kept of one evaluator run in the evidence record.
function slim(r) {
  return r.ok
    ? { ok: true, metrics: r.metrics, wallMs: r.wallMs }
    : { ok: false, error: r.error, detail: r.detail, exit: r.exit, wallMs: r.wallMs, log: r.log }
}
