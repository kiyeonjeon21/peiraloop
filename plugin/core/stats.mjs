// Statistics for paired, interleaved comparisons. Pure functions, no dependencies.
//
// A noisy comparison produces one difference per block: one incumbent run and one candidate run
// in random order. Benchmark noise is heavy-tailed (a run lands on a slow core, a GC pause, a
// background job), so the decision uses a distribution-free procedure that a few outliers cannot
// swing: the Wilcoxon signed-rank confidence bound on the Hodges-Lehmann shift (the median of all
// pairwise averages of differences). It assumes the differences are symmetric around their
// centre, which randomizing the order within each block makes reasonable.
//
// A candidate is accepted when the lower confidence bound of its improvement is above the minimum
// effect, and rejected when the upper bound is below it. The test is repeated at a few predeclared
// looks with alpha split evenly across them (Bonferroni), so the chance of a false accept per trial
// stays at or below alpha however early the sampling stops.

export function mean(xs) {
  return xs.reduce((a, b) => a + b, 0) / xs.length
}

export function sd(xs) {
  if (xs.length < 2) return 0
  const m = mean(xs)
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1))
}

export function median(xs) {
  const s = [...xs].sort((a, b) => a - b)
  const n = s.length
  if (!n) return NaN
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2
}

// Robust spread: 1.4826 * median absolute deviation estimates the standard deviation of the
// bulk of the data without being dragged by outliers.
export function robustSd(xs) {
  const m = median(xs)
  return 1.4826 * median(xs.map(x => Math.abs(x - m)))
}

// Standard normal CDF (Abramowitz and Stegun 7.1.26 erf, error below 1.5e-7) and its inverse.
export function normCdf(z) {
  const x = Math.abs(z) / Math.SQRT2
  const t = 1 / (1 + 0.3275911 * x)
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf)
}

export function normQuantile(p) {
  let lo = -40, hi = 40
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2
    if (normCdf(mid) < p) lo = mid; else hi = mid
  }
  return (lo + hi) / 2
}

// ---------------------------------------------------------------------------
// Wilcoxon signed-rank distribution
// ---------------------------------------------------------------------------

const EXACT_MAX_N = 60
const cdfCache = new Map()

// P(T+ <= s) for s = 0..n(n+1)/2 under the null, exact by counting subsets of ranks.
function signedRankCdf(n) {
  if (cdfCache.has(n)) return cdfCache.get(n)
  const max = (n * (n + 1)) / 2
  const counts = new Float64Array(max + 1)
  counts[0] = 1
  for (let k = 1; k <= n; k++) for (let s = max; s >= k; s--) counts[s] += counts[s - k]
  const total = 2 ** n
  const cdf = new Float64Array(max + 1)
  let acc = 0
  for (let s = 0; s <= max; s++) { acc += counts[s]; cdf[s] = acc / total }
  cdfCache.set(n, cdf)
  return cdf
}

// The largest c with P(T+ <= c) <= a, or -1 when even c = 0 is too likely.
// The (c+1)-th smallest Walsh average is then a lower confidence bound at level 1 - a.
export function criticalRank(n, a) {
  if (n < 1) return -1
  if (n <= EXACT_MAX_N) {
    const cdf = signedRankCdf(n)
    let c = -1
    while (c + 1 < cdf.length && cdf[c + 1] <= a) c++
    return c
  }
  const mu = (n * (n + 1)) / 4
  const sigma = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24)
  return Math.max(-1, Math.floor(mu + normQuantile(a) * sigma - 0.5))
}

// All pairwise averages (d_i + d_j) / 2 with i <= j, sorted.
export function walshAverages(xs) {
  const out = []
  for (let i = 0; i < xs.length; i++) for (let j = i; j < xs.length; j++) out.push((xs[i] + xs[j]) / 2)
  return out.sort((a, b) => a - b)
}

// Hodges-Lehmann estimate with one-sided bounds at the given levels.
export function hodgesLehmann(xs, { lowerAlpha, upperAlpha }) {
  const w = walshAverages(xs)
  const est = median(w)
  const cl = criticalRank(xs.length, lowerAlpha)
  const cu = criticalRank(xs.length, upperAlpha)
  return {
    estimate: est,
    lower: cl < 0 ? -Infinity : w[cl],
    upper: cu < 0 ? Infinity : w[w.length - 1 - cu],
  }
}

// ---------------------------------------------------------------------------
// Effect scale
// ---------------------------------------------------------------------------

// A relative minimum effect compares log ratios, so a 5% speed-up is the same size at 10 ms and
// at 10 s. An absolute one compares plain differences. Positive is always better.
export function improvement(incumbent, candidate, { direction, mode }) {
  if (mode === 'relative') {
    if (!(incumbent > 0) || !(candidate > 0)) return NaN
    return direction === 'minimize' ? Math.log(incumbent / candidate) : Math.log(candidate / incumbent)
  }
  return direction === 'minimize' ? incumbent - candidate : candidate - incumbent
}

export function threshold(minEffect) {
  if (minEffect.relative !== undefined) return { mode: 'relative', delta: Math.log(1 + minEffect.relative) }
  return { mode: 'absolute', delta: minEffect.absolute }
}

// Back to the user's scale: a relative change (0.05 = 5% better) or an absolute one.
export function toUserScale(x, mode) {
  return mode === 'relative' ? Math.exp(x) - 1 : x
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

// Estimate with a two-sided 95% interval, for reporting.
export function summarize(diffs) {
  const hl = hodgesLehmann(diffs, { lowerAlpha: 0.025, upperAlpha: 0.025 })
  return { n: diffs.length, estimate: hl.estimate, ci: [hl.lower, hl.upper] }
}

// The per-look levels of a sequential plan.
export function lookPlan(sampling, fixedBlocks = null) {
  if (fixedBlocks) return { looks: [fixedBlocks], alphaLook: sampling.alpha, futilityLook: 0 }
  const k = sampling.looks.length
  return { looks: sampling.looks, alphaLook: sampling.alpha / k, futilityLook: sampling.futility / k }
}

// One look of the sequential test.
//   accept        the lower bound at level 1 - alphaLook is above delta
//   reject        the upper bound at level 1 - futilityLook is below delta
//   continue      neither, before the last look
//   inconclusive  neither, at the last look
export function decideLook(diffs, { delta, alphaLook, futilityLook, last }) {
  const hl = hodgesLehmann(diffs, { lowerAlpha: alphaLook, upperAlpha: futilityLook > 0 ? futilityLook : 0 })
  let decision
  if (hl.lower > delta) decision = 'accept'
  else if (futilityLook > 0 && hl.upper < delta) decision = 'reject'
  else decision = last ? 'inconclusive' : 'continue'
  return { decision, n: diffs.length, estimate: hl.estimate, lower: hl.lower, upper: hl.upper }
}

// Run a whole sequential plan against a source of differences. Used by the simulation tests
// and mirrors compare() in measure.mjs.
export function sequential(nextDiff, { delta, plan }) {
  const diffs = []
  const max = plan.looks[plan.looks.length - 1]
  while (diffs.length < max) {
    diffs.push(nextDiff())
    const i = plan.looks.indexOf(diffs.length)
    if (i < 0) continue
    const look = decideLook(diffs, { delta, alphaLook: plan.alphaLook, futilityLook: plan.futilityLook, last: i === plan.looks.length - 1 })
    if (look.decision !== 'continue') return { ...look, diffs }
  }
}

// Roughly the smallest true improvement (on the internal scale) that the last look accepts with
// about 80% power, from an A/A calibration. Uses a robust spread and the 0.955 asymptotic
// efficiency of the signed-rank test under normal noise. An estimate, labelled as one.
export function detectableEffect(aaDiffs, { delta, n, alphaLook }) {
  const s = robustSd(aaDiffs)
  return delta + (normQuantile(1 - alphaLook) + normQuantile(0.8)) * s / Math.sqrt(0.955 * n)
}
