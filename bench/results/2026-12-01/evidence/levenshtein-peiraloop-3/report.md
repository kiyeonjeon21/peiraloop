# peiraloop run 20261201-022554-394a

Status: **finished** (stopped: max_trials).

## Result

Best trial: **t2** (`abf21057da`).
Re-measured against the baseline on fresh samples that played no part in selecting it: **+1243.2%** (13.4x, 95% interval +1220.6% to +1257.3%), 43.51 -> 3.238 ms.
This clears the minimum effect of 5.0% at alpha 0.05.

## Experiment

- Objective: minimize `ms`, minimum effect 5.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node bench/bench.js` (noisy), evaluator id `0c097ecdc418e332`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `correct == 1`
- Scope: `src/**`; protected: `.peiraloop/**`, `bench/**`, `test/**`, `package.json`
- Baseline: `0c96d672ed`, ms = 43
- Sampling: looks at 6, 12, 24 interleaved blocks, alpha 0.05 per trial split across looks, futility 0.1

## Calibration

- Median evaluator run: 176.3 ms over 12 block(s)
- Smallest effect the last look accepts with about 80% power: +6.3%
- Baseline against itself: -1.0% (95% interval -2.3% to +0.9%)

## Budget

- Time: 2.3 min of 20 min (measured, active sessions only)
- Agent cost: $0.39 of $1.00 (estimated at list price by the runtime)
- Tokens: 432321 input (372263 cache reads), 10770 output, over 6 agent call(s) (measured)
- Verified improvement +1243.2% for $0.39 and 2.3 min

## Trials

Outcomes: accepted 2, rejected 3, no_change 1.
5 candidate(s) reached a statistical decision; at alpha 0.05 each, the expected number of false accepts is at most 0.25. The confirmation above is the guard against them.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | accepted | +135.9% (+129.2%, +144.8%) | 6 | $0.07 | 21 s | Rewrite distance() as a single-row DP over typed arrays with precomputed char codes and common prefix/suffix trimming, to cut allocation and per-cell overhead. |
| t2 | accepted | +455.2% (+414.1%, +474.2%) | 6 | $0.08 | 31 s | Replace the O(n*m) single-row DP with Hyyro's blocked bit-parallel Levenshtein (32 pattern chars per word), keeping the prefix/suffix trim. |
| t3 | rejected | -2.8% (-12.4%, +0.4%) | 6 | $0.06 | 24 s | Add a single-word scalar fast path to the bit-parallel loop for patterns of at most 32 chars. It keeps pv and mv in locals, so it avoids the typed-array loads and stores and the per-block loop overhead. - worse than the incumbent |
| t4 | rejected | +0.8% (-2.4%, +4.3%) | 6 | $0.06 | 18 s | Compute the horizontal carry-out (hout) without an if/else chain, using (ph>>>31)-(mh>>>31) for non-last blocks and masked tests for the last block, so the inner loop has fewer unpredictable branches. - improvement below minEffect |
| t5 | no_change | - | - | $0.04 | 9 s | No change made. - agent had no worthwhile idea |
| t6 | rejected | -0.2% (-1.3%, +7.2%) | 6 | $0.07 | 24 s | Keep the PEQ table when it grows by copying the old contents into the new array. This is a correctness fix for large patterns and is not expected to speed anything up. - worse than the incumbent |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-022554-394a/<trial>`.
- Re-measure the best result: `peira reproduce best --run 20261201-022554-394a`.
- Create a branch at it (nothing is merged): `peira apply --run 20261201-022554-394a`.
- Evidence: `.peiraloop/runs/20261201-022554-394a/` (`trials.jsonl` has every raw sample in run order).
