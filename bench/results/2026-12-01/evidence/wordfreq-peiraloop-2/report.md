# peiraloop run 20261201-015526-fc24

Status: **finished** (stopped: max_trials).

## Result

Best trial: **t3** (`69116f759f`).
Re-measured against the baseline on fresh samples that played no part in selecting it: **+1307.7%** (14.1x, 95% interval +1287.1% to +1323.5%), 80.37 -> 5.713 ms.
This clears the minimum effect of 5.0% at alpha 0.05.

## Experiment

- Objective: minimize `ms`, minimum effect 5.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node bench/bench.js` (noisy), evaluator id `1ec4034df163f4f7`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `correct == 1`
- Scope: `src/**`; protected: `.peiraloop/**`, `bench/**`, `test/**`, `package.json`
- Baseline: `580283505c`, ms = 80.28
- Sampling: looks at 6, 12, 24 interleaved blocks, alpha 0.05 per trial split across looks, futility 0.1

## Calibration

- Median evaluator run: 132.4 ms over 12 block(s)
- Smallest effect the last look accepts with about 80% power: +6.7%
- Baseline against itself: -0.1% (95% interval -2.3% to +1.8%)

## Budget

- Time: 1.6 min of 20 min (measured, active sessions only)
- Agent cost: $0.30 of $1.00 (estimated at list price by the runtime)
- Tokens: 334072 input (283086 cache reads), 7207 output, over 6 agent call(s) (measured)
- Verified improvement +1307.7% for $0.30 and 1.6 min

## Trials

Outcomes: accepted 2, rejected 1, no_change 3.
3 candidate(s) reached a statistical decision; at alpha 0.05 each, the expected number of false accepts is at most 0.15. The confirmation above is the guard against them.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | accepted | +1015.1% (+980.1%, +1051.3%) | 6 | $0.05 | 11 s | Replace the O(n*unique) linear count lookup and per-char regex tokenizing with a Map counter and a single regex match on the lowercased text. |
| t2 | rejected | +0.4% (-5.6%, +6.3%) | 6 | $0.05 | 17 s | Avoid sorting all unique words by using a count histogram to find the k-th largest count and sorting only the entries at or above it. - improvement below minEffect |
| t3 | accepted | +26.1% (+22.7%, +27.7%) | 6 | $0.05 | 13 s | Count via a Map of word to index plus a Uint32Array, so repeated words need one Map lookup and an array increment instead of a get and a set. |
| t4 | no_change | - | - | $0.07 | 22 s | A hand-written scanner with a custom open-addressing hash table would avoid allocating 120k word strings and the Map hashing, and so run faster. - agent had no worthwhile idea |
| t5 | no_change | - | - | $0.05 | 17 s | Skipping the whole-text toLowerCase by matching case-insensitively would save a copy. - agent had no worthwhile idea |
| t6 | no_change | - | - | $0.04 | 6 s | No change made. - agent had no worthwhile idea |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-015526-fc24/<trial>`.
- Re-measure the best result: `peira reproduce best --run 20261201-015526-fc24`.
- Create a branch at it (nothing is merged): `peira apply --run 20261201-015526-fc24`.
- Evidence: `.peiraloop/runs/20261201-015526-fc24/` (`trials.jsonl` has every raw sample in run order).
