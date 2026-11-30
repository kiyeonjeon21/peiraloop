# peiraloop run 20261201-013812-8d1d

Status: **finished** (stopped: max_trials).

## Result

Best trial: **t6** (`a991d1699c`).
Re-measured against the baseline on fresh samples that played no part in selecting it: **+1217.7%** (13.2x, 95% interval +1195.5% to +1234.4%), 80.76 -> 6.124 ms.
This clears the minimum effect of 5.0% at alpha 0.05.

## Experiment

- Objective: minimize `ms`, minimum effect 5.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node bench/bench.js` (noisy), evaluator id `1ec4034df163f4f7`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `correct == 1`
- Scope: `src/**`; protected: `.peiraloop/**`, `bench/**`, `test/**`, `package.json`
- Baseline: `7a6fa23db9`, ms = 80.72
- Sampling: looks at 6, 12, 24 interleaved blocks, alpha 0.05 per trial split across looks, futility 0.1

## Calibration

- Median evaluator run: 133.4 ms over 12 block(s)
- Smallest effect the last look accepts with about 80% power: +6.2%
- Baseline against itself: +0.8% (95% interval -0.6% to +5.6%)

## Budget

- Time: 1.7 min of 20 min (measured, active sessions only)
- Agent cost: $0.32 of $1.00 (estimated at list price by the runtime)
- Tokens: 397764 input (345621 cache reads), 7498 output, over 6 agent call(s) (measured)
- Verified improvement +1217.7% for $0.32 and 1.7 min

## Trials

Outcomes: accepted 4, rejected 2.
6 candidate(s) reached a statistical decision; at alpha 0.05 each, the expected number of false accepts is at most 0.30. The confirmation above is the guard against them.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | accepted | +219.2% (+209.4%, +228.3%) | 6 | $0.05 | 11 s | Replace the linear-scan counts.find() in topWords with a Map for O(1) counting, removing the quadratic cost. |
| t2 | accepted | +231.3% (+216.8%, +239.2%) | 6 | $0.05 | 17 s | Replace the per-character regex tokenizer and intermediate words array with a charCode scan that slices word runs and counts straight into the Map, which should cut tokenization time. |
| t3 | rejected | -1.9% (-4.6%, -0.9%) | 6 | $0.06 | 19 s | Lowercase each word once at its boundary (using an `upper` flag) instead of concatenating partial slices every time an uppercase letter appears, to cut string allocation on capitalized words. - worse than the incumbent |
| t4 | rejected | +1.3% (-0.9%, +3.5%) | 6 | $0.06 | 16 s | Replace the full sort of all distinct words with a bounded top-k insertion selection, which should skip the O(n log n) sort and the intermediate object array. - improvement below minEffect |
| t5 | accepted | +9.4% (+6.6%, +12.3%) | 6 | $0.05 | 16 s | Lowercase the whole text once with toLowerCase() and scan with a simple a-z/apostrophe check, slicing each word once, which removes the per-character case and non-ASCII handling. |
| t6 | accepted | +12.8% (+6.1%, +14.4%) | 6 | $0.05 | 12 s | Store a mutable {count} object per distinct word in the Map, so each word occurrence does one hash lookup (get, then increment) instead of two (get then set). |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-013812-8d1d/<trial>`.
- Re-measure the best result: `peira reproduce best --run 20261201-013812-8d1d`.
- Create a branch at it (nothing is merged): `peira apply --run 20261201-013812-8d1d`.
- Evidence: `.peiraloop/runs/20261201-013812-8d1d/` (`trials.jsonl` has every raw sample in run order).
