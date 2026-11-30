# peiraloop run 20261201-021920-4fe3

Status: **finished** (stopped: max_trials).

## Result

Best trial: **t6** (`01d7daaffa`).
Re-measured against the baseline on fresh samples that played no part in selecting it: **+3782.4%** (38.8x, exact), 324531 -> 8359 bytes.
This clears the minimum effect of 2.0%.

## Experiment

- Objective: minimize `bytes`, minimum effect 2.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node bench/bench.js` (deterministic), evaluator id `513c6148b77a5051`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `correct == 1`
- Scope: `src/**`; protected: `.peiraloop/**`, `bench/**`, `test/**`, `package.json`
- Baseline: `75870c647d`, bytes = 324531

## Calibration

- Median evaluator run: 50.44 ms over 1 block(s)

## Budget

- Time: 3.1 min of 20 min (measured, active sessions only)
- Agent cost: $0.55 of $1.00 (estimated at list price by the runtime)
- Tokens: 647564 input (572464 cache reads), 18904 output, over 6 agent call(s) (measured)
- Verified improvement +3782.4% for $0.55 and 3.1 min

## Trials

Outcomes: accepted 6.
6 candidate(s) reached a statistical decision; at alpha 0.05 each, the expected number of false accepts is at most 0.30. The confirmation above is the guard against them.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | accepted | +1453.8% (exact) | 1 | $0.08 | 21 s | Replace JSON text encoding with a compact binary varint format (delta-coded timestamps, sensor string table with the ok flag packed into the index, delta-coded integer cents for temp) to cut bytes by about 94%. |
| t2 | accepted | +31.4% (exact) | 1 | $0.06 | 16 s | Subtract the minimum timestamp delta (stored once in the header) before varint-encoding timestamp deltas, so jittered deltas fit in 1 byte instead of 2. |
| t3 | accepted | +42.8% (exact) | 1 | $0.08 | 25 s | Predict each record's sensor index as the previous index plus a stored stride mod K, and store only sparse exceptions (sensor mispredictions or ok=false) as gap and value pairs. This removes the 1-byte-per-record sensor/ok varint. |
| t4 | accepted | +15.2% (exact) | 1 | $0.09 | 27 s | Pack the timestamp-delta residuals as one mixed-radix big number with base (max-min+1), instead of a 1-byte varint each, so each residual costs about log2(range) bits. |
| t5 | accepted | +10.5% (exact) | 1 | $0.09 | 29 s | Pack temperature deltas as a mixed-radix big number with base (max-min+1) after subtracting the min, instead of 1-2 byte varints, so each costs about log2(201) bits. |
| t6 | accepted | +4.5% (exact) | 1 | $0.16 | 1.1 min | Code the temperature with a range coder instead of fixed-radix delta packing. The predictor is the mean of the previous 8 decoded values. The residuals use a discretized logistic model whose scale is chosen by the encoder and stored in the header. |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-021920-4fe3/<trial>`.
- Re-measure the best result: `peira reproduce best --run 20261201-021920-4fe3`.
- Create a branch at it (nothing is merged): `peira apply --run 20261201-021920-4fe3`.
- Evidence: `.peiraloop/runs/20261201-021920-4fe3/` (`trials.jsonl` has every raw sample in run order).
