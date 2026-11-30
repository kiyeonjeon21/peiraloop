# peiraloop run 20261201-013956-efd8

Status: **finished** (stopped: max_trials).

## Result

Best trial: **t6** (`1d41b2f8dd`).
Re-measured against the baseline on fresh samples that played no part in selecting it: **+3850.9%** (39.5x, exact), 324531 -> 8214 bytes.
This clears the minimum effect of 2.0%.

## Experiment

- Objective: minimize `bytes`, minimum effect 2.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node bench/bench.js` (deterministic), evaluator id `513c6148b77a5051`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `correct == 1`
- Scope: `src/**`; protected: `.peiraloop/**`, `bench/**`, `test/**`, `package.json`
- Baseline: `037b754697`, bytes = 324531

## Calibration

- Median evaluator run: 49.58 ms over 1 block(s)

## Budget

- Time: 2.2 min of 20 min (measured, active sessions only)
- Agent cost: $0.44 of $1.00 (estimated at list price by the runtime)
- Tokens: 563519 input (496114 cache reads), 12516 output, over 6 agent call(s) (measured)
- Verified improvement +3850.9% for $0.44 and 2.2 min

## Trials

Outcomes: accepted 6.
6 candidate(s) reached a statistical decision; at alpha 0.05 each, the expected number of false accepts is at most 0.30. The confirmation above is the guard against them.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | accepted | +1453.8% (exact) | 1 | $0.08 | 24 s | Replace JSON text with a compact binary encoding: a sensor dictionary plus per-record varint deltas for ts and temp (in centi-units), with the ok flag packed into the sensor index. This should cut the size by about 15x. |
| t2 | accepted | +66.6% (exact) | 1 | $0.05 | 13 s | Brotli-compress the binary varint body (new format byte 2, kept only if smaller) to exploit the residual regularity in the sensor index and deltas. |
| t3 | accepted | +23.7% (exact) | 1 | $0.06 | 17 s | Lay the body out as separate columns (ts deltas, sensor indices, ok bytes, temp deltas) instead of interleaved per-record varints, so Brotli can model each stream's statistics and the cyclic sensor pattern. |
| t4 | accepted | +15.3% (exact) | 1 | $0.07 | 19 s | Store ts deltas minus the minimum delta (min stored once) as non-negative varints, so the jittery 1000-1049 ms deltas fit in one byte instead of a 2-byte zigzag varint that Brotli models poorly. |
| t5 | accepted | +4.4% (exact) | 1 | $0.07 | 20 s | Code each temperature as the residual from the rounded mean of the previous 16 temps, not from the previous temp. The noise is independent per reading, so this should cut the residual entropy. |
| t6 | accepted | +2.5% (exact) | 1 | $0.11 | 39 s | Predict each temperature with a linear least-squares fit over the previous 64 temps, extrapolated one step, instead of the mean of the last 16. The mean lags a sinusoidal trend, and the fit removes that bias. |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-013956-efd8/<trial>`.
- Re-measure the best result: `peira reproduce best --run 20261201-013956-efd8`.
- Create a branch at it (nothing is merged): `peira apply --run 20261201-013956-efd8`.
- Evidence: `.peiraloop/runs/20261201-013956-efd8/` (`trials.jsonl` has every raw sample in run order).
