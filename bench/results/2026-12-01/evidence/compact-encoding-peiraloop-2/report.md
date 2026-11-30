# peiraloop run 20261201-015957-5135

Status: **finished** (stopped: max_trials).

## Result

Best trial: **t3** (`aabef3e2ed`).
Re-measured against the baseline on fresh samples that played no part in selecting it: **+3809.1%** (39.1x, exact), 324531 -> 8302 bytes.
This clears the minimum effect of 2.0%.

## Experiment

- Objective: minimize `bytes`, minimum effect 2.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node bench/bench.js` (deterministic), evaluator id `513c6148b77a5051`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `correct == 1`
- Scope: `src/**`; protected: `.peiraloop/**`, `bench/**`, `test/**`, `package.json`
- Baseline: `37dd93563e`, bytes = 324531

## Calibration

- Median evaluator run: 55.84 ms over 1 block(s)

## Budget

- Time: 3.2 min of 20 min (measured, active sessions only)
- Agent cost: $0.56 of $1.00 (estimated at list price by the runtime)
- Tokens: 796142 input (719629 cache reads), 18436 output, over 6 agent call(s) (measured)
- Verified improvement +3809.1% for $0.56 and 3.2 min

## Trials

Outcomes: accepted 3, rejected 2, no_change 1.
5 candidate(s) reached a statistical decision; at alpha 0.05 each, the expected number of false accepts is at most 0.25. The confirmation above is the guard against them.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | accepted | +1408.7% (exact) | 1 | $0.07 | 21 s | Replace JSON text with a columnar binary format (varint delta-coded timestamps, sensor dictionary, zigzag delta of integer cents, bit-packed ok flags) with a JSON fallback for non-conforming input. |
| t2 | accepted | +136.6% (exact) | 1 | $0.10 | 34 s | Split the varint streams into separate columns, code the sensor index as a delta modulo the dictionary size, and compress the whole payload with brotli (new format byte 2). This should cut bytes well below 21511. |
| t3 | accepted | +9.5% (exact) | 1 | $0.10 | 35 s | Predict temp from the rounded mean of the previous 8 values, and subtract the minimum ts delta before coding. Residuals then mostly fit in one varint byte and the ts deltas become small single-byte symbols, which brotli codes better. Bytes go from 9093 to 8302, about 8.7% lower. |
| t4 | rejected | +1.4% (exact) | 1 | $0.11 | 42 s | Predict temp with a least-squares linear fit over the last 64 values, extrapolated one step. The mean of 8 lags the sine trend, so the residuals should be smaller. - improvement below minEffect |
| t5 | rejected | +0.1% (exact) | 1 | $0.08 | 23 s | Drop zigzag on the ts deltas after the first record, because minus-min deltas are never negative. This leaves a smaller alphabet of 50 symbols instead of about 99 for brotli to model. - improvement below minEffect |
| t6 | no_change | - | - | $0.10 | 39 s | No change made. I found no single change that is likely to clear the 2% threshold. - agent had no worthwhile idea |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-015957-5135/<trial>`.
- Re-measure the best result: `peira reproduce best --run 20261201-015957-5135`.
- Create a branch at it (nothing is merged): `peira apply --run 20261201-015957-5135`.
- Evidence: `.peiraloop/runs/20261201-015957-5135/` (`trials.jsonl` has every raw sample in run order).
