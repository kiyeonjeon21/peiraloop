# peiraloop run 20261201-020655-aad9

Status: **finished** (stopped: max_trials).

## Result

Best trial: **t3** (`3e541d0171`).
Re-measured against the baseline on fresh samples that played no part in selecting it: **+1275.7%** (13.8x, 95% interval +1260.3% to +1293.0%), 43.21 -> 3.134 ms.
This clears the minimum effect of 5.0% at alpha 0.05.

## Experiment

- Objective: minimize `ms`, minimum effect 5.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node bench/bench.js` (noisy), evaluator id `0c097ecdc418e332`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `correct == 1`
- Scope: `src/**`; protected: `.peiraloop/**`, `bench/**`, `test/**`, `package.json`
- Baseline: `27c7589b49`, ms = 44.06
- Sampling: looks at 6, 12, 24 interleaved blocks, alpha 0.05 per trial split across looks, futility 0.1

## Calibration

- Median evaluator run: 179.2 ms over 12 block(s)
- Smallest effect the last look accepts with about 80% power: +8.4%
- Baseline against itself: +0.7% (95% interval -2.6% to +4.2%)

## Budget

- Time: 2.9 min of 20 min (measured, active sessions only)
- Agent cost: $0.48 of $1.00 (estimated at list price by the runtime)
- Tokens: 644903 input (576883 cache reads), 15218 output, over 6 agent call(s) (measured)
- Verified improvement +1275.7% for $0.48 and 2.9 min

## Trials

Outcomes: accepted 3, no_change 3.
3 candidate(s) reached a statistical decision; at alpha 0.05 each, the expected number of false accepts is at most 0.15. The confirmation above is the guard against them.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | accepted | +84.7% (+72.0%, +100.5%) | 6 | $0.06 | 16 s | Rewrite distance() with common prefix/suffix trimming, a single Int32Array row, charCodeAt, and the shorter string as the row, to cut per-cell work. |
| t2 | accepted | +23.5% (+15.3%, +32.1%) | 6 | $0.05 | 14 s | Precompute the row string's char codes into a Uint16Array once, so the inner loop reads from a typed array instead of calling charCodeAt per cell. |
| t3 | accepted | +496.9% (+472.2%, +513.2%) | 6 | $0.22 | 1.6 min | Replace the O(n*m) DP row with the Myers/Hyyro bit-parallel algorithm (single 32-bit word for short rows, blocked multi-word for longer rows), so each 32 cells are computed per step instead of one. |
| t4 | no_change | - | - | $0.07 | 19 s | Replacing the branchy horizontal-delta carry (hout) in the multi-word Myers loop with a branchless sign-bit extraction would speed up the blocked path. - agent had no worthwhile idea |
| t5 | no_change | - | - | $0.05 | 9 s | No change made. - agent had no worthwhile idea |
| t6 | no_change | - | - | $0.03 | 4 s | No change made. - agent had no worthwhile idea |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-020655-aad9/<trial>`.
- Re-measure the best result: `peira reproduce best --run 20261201-020655-aad9`.
- Create a branch at it (nothing is merged): `peira apply --run 20261201-020655-aad9`.
- Evidence: `.peiraloop/runs/20261201-020655-aad9/` (`trials.jsonl` has every raw sample in run order).
