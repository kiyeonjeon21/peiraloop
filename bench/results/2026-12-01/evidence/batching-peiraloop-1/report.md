# peiraloop run 20261201-015304-3372

Status: **finished** (stopped: no_progress).

## Result

Best trial: **t1** (`29c3e83388`).
Re-measured against the baseline on fresh samples that played no part in selecting it: **+544.0%** (6.4x, exact), 28.58 -> 4.438 p99_ms.
This clears the minimum effect of 2.0%.

## Experiment

- Objective: minimize `p99_ms`, minimum effect 2.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node sim/bench.js` (deterministic), evaluator id `766920bcad036474`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `workers <= 2`, `dropped == 0`
- Scope: `config.json`; protected: `.peiraloop/**`, `sim/**`, `test/**`, `package.json`
- Baseline: `08583628c6`, p99_ms = 28.58

## Calibration

- Median evaluator run: 41.38 ms over 1 block(s)

## Budget

- Time: 52 s of 20 min (measured, active sessions only)
- Agent cost: $0.21 of $1.00 (estimated at list price by the runtime)
- Tokens: 282371 input (243082 cache reads), 3036 output, over 5 agent call(s) (measured)
- Verified improvement +544.0% for $0.21 and 52 s

## Trials

Outcomes: accepted 1, no_change 4.
1 candidate(s) reached a statistical decision; at alpha 0.05 each, the expected number of false accepts is at most 0.05. The confirmation above is the guard against them.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | accepted | +544.0% (exact) | 1 | $0.06 | 19 s | Change config.json to batchSize 8 and flushMs 1 (from 64 and 20), so requests no longer wait up to 20 ms for a batch to fill. |
| t2 | no_change | - | - | $0.05 | 14 s | No change: the config is at a plateau, and no tested config.json value beats the current best by 2%. - agent had no worthwhile idea |
| t3 | no_change | - | - | $0.04 | 10 s | batchSize 4 with flushMs 1 might cut p99 further than batchSize 8. - agent had no worthwhile idea |
| t4 | no_change | - | - | $0.03 | 4 s | No change made. - agent had no worthwhile idea |
| t5 | no_change | - | - | $0.03 | 5 s | No change made. - agent had no worthwhile idea |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-015304-3372/<trial>`.
- Re-measure the best result: `peira reproduce best --run 20261201-015304-3372`.
- Create a branch at it (nothing is merged): `peira apply --run 20261201-015304-3372`.
- Evidence: `.peiraloop/runs/20261201-015304-3372/` (`trials.jsonl` has every raw sample in run order).
