# peiraloop run 20261201-021148-9a12

Status: **finished** (stopped: max_trials).

## Result

Best trial: **t2** (`f5d5fb8c22`).
Re-measured against the baseline on fresh samples that played no part in selecting it: **+535.1%** (6.4x, exact), 28.58 -> 4.501 p99_ms.
This clears the minimum effect of 2.0%.

## Experiment

- Objective: minimize `p99_ms`, minimum effect 2.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node sim/bench.js` (deterministic), evaluator id `766920bcad036474`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `workers <= 2`, `dropped == 0`
- Scope: `config.json`; protected: `.peiraloop/**`, `sim/**`, `test/**`, `package.json`
- Baseline: `91fc795ced`, p99_ms = 28.58

## Calibration

- Median evaluator run: 41.03 ms over 1 block(s)

## Budget

- Time: 1.5 min of 20 min (measured, active sessions only)
- Agent cost: $0.34 of $1.00 (estimated at list price by the runtime)
- Tokens: 518222 input (462992 cache reads), 6844 output, over 6 agent call(s) (measured)
- Verified improvement +535.1% for $0.34 and 1.5 min

## Trials

Outcomes: accepted 2, rejected 1, no_change 3.
3 candidate(s) reached a statistical decision; at alpha 0.05 each, the expected number of false accepts is at most 0.15. The confirmation above is the guard against them.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | accepted | +419.1% (exact) | 1 | $0.05 | 13 s | Lowering flushMs from 20 to 2 in config.json cuts the time requests wait for a batch to fill, so p99 latency drops. |
| t2 | accepted | +22.3% (exact) | 1 | $0.04 | 8 s | Lowering flushMs from 2 to 1 in config.json shortens the batch-fill wait further, so p99 latency drops below 5.5 ms. |
| t3 | rejected | +2.0% (exact) | 1 | $0.08 | 26 s | Lowering batchSize from 64 to 7 in config.json (flushMs stays 1) cuts per-batch service time and the wait to fill a batch, so p99 drops slightly from 4.501 to about 4.414. - improvement below minEffect |
| t4 | no_change | - | - | $0.05 | 14 s | No change made. The config is at a local optimum, and no setting I tried beats the current best by 2% or more. - agent had no worthwhile idea |
| t5 | no_change | - | - | $0.05 | 9 s | No change made. - agent had no worthwhile idea |
| t6 | no_change | - | - | $0.06 | 18 s | No change made. - agent had no worthwhile idea |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-021148-9a12/<trial>`.
- Re-measure the best result: `peira reproduce best --run 20261201-021148-9a12`.
- Create a branch at it (nothing is merged): `peira apply --run 20261201-021148-9a12`.
- Evidence: `.peiraloop/runs/20261201-021148-9a12/` (`trials.jsonl` has every raw sample in run order).
