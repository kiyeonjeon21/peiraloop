# peiraloop run 20261201-023200-e344

Status: **finished** (stopped: no_progress).

## Result

Best trial: **t1** (`0d54845bcd`).
Re-measured against the baseline on fresh samples that played no part in selecting it: **+535.1%** (6.4x, exact), 28.58 -> 4.501 p99_ms.
This clears the minimum effect of 2.0%.

## Experiment

- Objective: minimize `p99_ms`, minimum effect 2.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node sim/bench.js` (deterministic), evaluator id `766920bcad036474`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `workers <= 2`, `dropped == 0`
- Scope: `config.json`; protected: `.peiraloop/**`, `sim/**`, `test/**`, `package.json`
- Baseline: `3511e40372`, p99_ms = 28.58

## Calibration

- Median evaluator run: 41.52 ms over 1 block(s)

## Budget

- Time: 1.1 min of 20 min (measured, active sessions only)
- Agent cost: $0.28 of $1.00 (estimated at list price by the runtime)
- Tokens: 386127 input (337464 cache reads), 4736 output, over 5 agent call(s) (measured)
- Verified improvement +535.1% for $0.28 and 1.1 min

## Trials

Outcomes: accepted 1, rejected 1, no_change 3.
2 candidate(s) reached a statistical decision; at alpha 0.05 each, the expected number of false accepts is at most 0.10. The confirmation above is the guard against them.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | accepted | +535.1% (exact) | 1 | $0.08 | 18 s | Cut flushMs from 20 to 1 (and batchSize from 64 to 32) in config.json, so requests stop waiting for the flush timer and p99 drops. |
| t2 | rejected | +2.0% (exact) | 1 | $0.06 | 18 s | Lower batchSize from 32 to 7 (flushMs stays 1) so batches dispatch sooner and run shorter, trimming p99. - improvement below minEffect |
| t3 | no_change | - | - | $0.05 | 11 s | No change made: a batchSize and flushMs grid found nothing at least 2% better than the current best. - agent had no worthwhile idea |
| t4 | no_change | - | - | $0.05 | 16 s | No change made. Nothing in config.json should beat the current best by at least 2%. - agent had no worthwhile idea |
| t5 | no_change | - | - | $0.03 | 3 s | No change made. - agent had no worthwhile idea |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-023200-e344/<trial>`.
- Re-measure the best result: `peira reproduce best --run 20261201-023200-e344`.
- Create a branch at it (nothing is merged): `peira apply --run 20261201-023200-e344`.
- Evidence: `.peiraloop/runs/20261201-023200-e344/` (`trials.jsonl` has every raw sample in run order).
