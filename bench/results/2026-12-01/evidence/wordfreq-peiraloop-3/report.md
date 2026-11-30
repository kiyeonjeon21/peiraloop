# peiraloop run 20261201-021518-4984

Status: **finished** (stopped: max_trials).

## Result

Best trial: **t3** (`da8e18ddb6`).
Re-measured against the baseline on fresh samples that played no part in selecting it: **+1157.3%** (12.6x, 95% interval +1138.8% to +1176.5%), 79.2 -> 6.325 ms.
This clears the minimum effect of 5.0% at alpha 0.05.

## Experiment

- Objective: minimize `ms`, minimum effect 5.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node bench/bench.js` (noisy), evaluator id `1ec4034df163f4f7`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `correct == 1`
- Scope: `src/**`; protected: `.peiraloop/**`, `bench/**`, `test/**`, `package.json`
- Baseline: `8b415e3bbe`, ms = 79.72
- Sampling: looks at 6, 12, 24 interleaved blocks, alpha 0.05 per trial split across looks, futility 0.1

## Calibration

- Median evaluator run: 131.9 ms over 12 block(s)
- Smallest effect the last look accepts with about 80% power: +6.9%
- Baseline against itself: -1.9% (95% interval -3.7% to -0.1%)

## Budget

- Time: 1.7 min of 20 min (measured, active sessions only)
- Agent cost: $0.33 of $1.00 (estimated at list price by the runtime)
- Tokens: 422638 input (368599 cache reads), 7604 output, over 6 agent call(s) (measured)
- Verified improvement +1157.3% for $0.33 and 1.7 min

## Trials

Outcomes: accepted 3, no_change 2, rejected 1.
4 candidate(s) reached a statistical decision; at alpha 0.05 each, the expected number of false accepts is at most 0.20. The confirmation above is the guard against them.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | accepted | +222.8% (+205.2%, +241.3%) | 6 | $0.05 | 11 s | Replace the O(n*unique) linear counts.find with a Map-based count to cut counting time. |
| t2 | accepted | +228.7% (+219.9%, +264.5%) | 6 | $0.06 | 18 s | Replace the per-character for-of loop (toLowerCase, regex test, string concat, intermediate words array) with a charCodeAt scan that slices whole words and counts them directly into the Map. |
| t3 | accepted | +18.9% (+13.5%, +22.0%) | 6 | $0.06 | 23 s | Add an ASCII fast path that slices a word and counts it directly, lowercasing only if it had an uppercase letter, and use a mutable counter object so each word needs one Map lookup instead of two. |
| t4 | no_change | - | - | $0.06 | 16 s | Replace the three range comparisons per character with a 128-entry Uint8Array class lookup table. - agent had no worthwhile idea |
| t5 | rejected | +3.0% (-2.5%, +5.7%) | 6 | $0.06 | 16 s | Build a count histogram to find the k-th largest count, then sort only entries at or above that threshold, instead of sorting every unique word. - improvement below minEffect |
| t6 | no_change | - | - | $0.04 | 6 s | No change made. - agent had no worthwhile idea |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-021518-4984/<trial>`.
- Re-measure the best result: `peira reproduce best --run 20261201-021518-4984`.
- Create a branch at it (nothing is merged): `peira apply --run 20261201-021518-4984`.
- Evidence: `.peiraloop/runs/20261201-021518-4984/` (`trials.jsonl` has every raw sample in run order).
