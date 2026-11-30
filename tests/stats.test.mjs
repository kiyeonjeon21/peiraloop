import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  criticalRank, walshAverages, hodgesLehmann, decideLook, sequential, lookPlan, improvement,
  threshold, toUserScale, normCdf, normQuantile, robustSd, detectableEffect, median,
} from '../plugin/core/stats.mjs'
import { rng } from '../plugin/core/util.mjs'

test('signed-rank critical values match published tables', () => {
  // Two-sided 0.05 critical values (one-sided 0.025): n=6 -> 0, n=10 -> 8, n=20 -> 52, n=30 -> 137.
  assert.equal(criticalRank(5, 0.025), -1)
  assert.equal(criticalRank(6, 0.025), 0)
  assert.equal(criticalRank(10, 0.025), 8)
  assert.equal(criticalRank(20, 0.025), 52)
  assert.equal(criticalRank(30, 0.025), 137)
  // The normal approximation above the exact range stays close to the exact value.
  const exact60 = criticalRank(60, 0.025)
  const approx61 = criticalRank(61, 0.025)
  assert.ok(approx61 > exact60 && approx61 - exact60 < 40, `${exact60} vs ${approx61}`)
})

test('normal helpers are accurate enough', () => {
  assert.ok(Math.abs(normCdf(1.959964) - 0.975) < 1e-6)
  assert.ok(Math.abs(normQuantile(0.975) - 1.959964) < 1e-4)
  assert.ok(Math.abs(normQuantile(0.8) - 0.841621) < 1e-4)
})

test('Hodges-Lehmann estimate and bounds', () => {
  assert.deepEqual(walshAverages([1, 3]), [1, 2, 3])
  const hl = hodgesLehmann([1, 2, 3, 4, 5, 6], { lowerAlpha: 0.025, upperAlpha: 0.025 })
  assert.equal(hl.estimate, 3.5)
  assert.equal(hl.lower, 1)
  assert.equal(hl.upper, 6)
  // One wild outlier barely moves the estimate.
  const clean = hodgesLehmann([0.1, 0.11, 0.09, 0.1, 0.12, 0.1, 0.08, 0.1], { lowerAlpha: 0.025, upperAlpha: 0.025 })
  const dirty = hodgesLehmann([0.1, 0.11, 0.09, 0.1, 0.12, 0.1, 0.08, 5], { lowerAlpha: 0.025, upperAlpha: 0.025 })
  assert.ok(Math.abs(clean.estimate - dirty.estimate) < 0.02)
  assert.ok(dirty.lower > 0.05)
})

test('decideLook accepts, rejects and continues', () => {
  const opts = { delta: Math.log(1.05), alphaLook: 0.05 / 3, futilityLook: 0.1 / 3, last: false }
  assert.equal(decideLook([0.3, 0.31, 0.29, 0.3, 0.32, 0.28], opts).decision, 'accept')
  assert.equal(decideLook([-0.1, -0.12, -0.09, -0.1, -0.11, -0.1], opts).decision, 'reject')
  assert.equal(decideLook([0.1, -0.1, 0.05, -0.02, 0.2, -0.15], opts).decision, 'continue')
  assert.equal(decideLook([0.1, -0.1, 0.05, -0.02, 0.2, -0.15], { ...opts, last: true }).decision, 'inconclusive')
  // Identical differences are exact: no spread, so the bounds equal the value.
  assert.equal(decideLook([0.2, 0.2, 0.2, 0.2, 0.2, 0.2], opts).decision, 'accept')
  assert.equal(decideLook([0, 0, 0, 0, 0, 0], opts).decision, 'reject')
})

test('effect scale: relative log ratios, absolute differences, positive is better', () => {
  assert.ok(improvement(100, 50, { direction: 'minimize', mode: 'relative' }) > 0)
  assert.ok(improvement(100, 50, { direction: 'maximize', mode: 'relative' }) < 0)
  assert.equal(improvement(10, 7, { direction: 'minimize', mode: 'absolute' }), 3)
  assert.ok(Number.isNaN(improvement(0, 5, { direction: 'minimize', mode: 'relative' })))
  const { mode, delta } = threshold({ relative: 0.05 })
  assert.ok(Math.abs(toUserScale(delta, mode) - 0.05) < 1e-12)
  assert.equal(threshold({ absolute: 2 }).delta, 2)
})

test('robust spread ignores outliers', () => {
  const xs = [1, 1.1, 0.9, 1, 1.05, 0.95, 1, 100]
  assert.ok(robustSd(xs) < 0.2)
  assert.equal(median([3, 1, 2]), 2)
})

// ---------------------------------------------------------------------------
// Simulation: the sequential plan keeps false accepts at or below alpha
// ---------------------------------------------------------------------------

function noiseSource(seed, { effect, sd, outlierRate = 0, outlierScale = 8 }) {
  const r = rng(seed)
  const gauss = () => Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r())
  return () => effect + (r() < outlierRate ? outlierScale : 1) * sd * gauss()
}

function acceptRate({ effect, delta, sd, outlierRate = 0, sims = 2000, sampling = { looks: [6, 12, 24], alpha: 0.05, futility: 0.1 } }) {
  const plan = lookPlan(sampling)
  let accepts = 0, blocks = 0
  for (let i = 0; i < sims; i++) {
    const res = sequential(noiseSource(`sim-${effect}-${sd}-${outlierRate}-${i}`, { effect, sd, outlierRate }), { delta, plan })
    if (res.decision === 'accept') accepts++
    blocks += res.diffs.length
  }
  return { rate: accepts / sims, meanBlocks: blocks / sims }
}

// Binomial tolerance: three standard errors above alpha.
const tolerance = (alpha, n) => alpha + 3 * Math.sqrt(alpha * (1 - alpha) / n)

test('false accepts stay below alpha when there is no effect (minEffect 0)', () => {
  const r = acceptRate({ effect: 0, delta: 0, sd: 0.05 })
  assert.ok(r.rate <= tolerance(0.05, 2000), `rate ${r.rate}`)
})

test('false accepts stay below alpha at the minimum-effect boundary', () => {
  const delta = Math.log(1.05)
  const r = acceptRate({ effect: delta, delta, sd: 0.05 })
  assert.ok(r.rate <= tolerance(0.05, 2000), `rate ${r.rate}`)
})

test('false accepts stay below alpha with heavy-tailed noise', () => {
  const r = acceptRate({ effect: 0, delta: 0, sd: 0.03, outlierRate: 0.15 })
  assert.ok(r.rate <= tolerance(0.05, 2000), `rate ${r.rate}`)
})

test('a no-effect candidate is usually rejected early, not run to the last look', () => {
  const r = acceptRate({ effect: 0, delta: Math.log(1.05), sd: 0.02, sims: 500 })
  assert.equal(r.rate, 0)
  assert.ok(r.meanBlocks < 12, `mean blocks ${r.meanBlocks}`)
})

test('power: a real effect of twice the minimum is usually accepted, and big effects stop at the first look', () => {
  const delta = Math.log(1.05)
  const r = acceptRate({ effect: 2 * delta, delta, sd: 0.03, sims: 500 })
  assert.ok(r.rate > 0.8, `power ${r.rate}`)
  const big = acceptRate({ effect: 0.5, delta, sd: 0.03, sims: 200 })
  assert.equal(big.rate, 1)
  assert.equal(big.meanBlocks, 6)
})

test('outliers cost little power', () => {
  const delta = Math.log(1.05)
  const r = acceptRate({ effect: 2 * delta, delta, sd: 0.03, outlierRate: 0.1, sims: 500 })
  assert.ok(r.rate > 0.7, `power ${r.rate}`)
})

test('detectable effect estimate is in the right range', () => {
  const r = rng('aa')
  const aa = Array.from({ length: 12 }, () => 0.03 * Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r()))
  const plan = lookPlan({ looks: [6, 12, 24], alpha: 0.05, futility: 0.1 })
  const d = detectableEffect(aa, { delta: Math.log(1.05), n: 24, alphaLook: plan.alphaLook })
  assert.ok(d > Math.log(1.05) && d < Math.log(1.05) + 0.1, `${d}`)
})
