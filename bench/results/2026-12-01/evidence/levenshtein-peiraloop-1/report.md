# peiraloop run 20261201-014615-945f

Status: **finished** (stopped: max_trials).

## Result

Best trial: **t5** (`1ed20a537f`).
Re-measured against the baseline on fresh samples that played no part in selecting it: **+915.4%** (10.2x, 95% interval +901.7% to +932.2%), 43.71 -> 4.319 ms.
This clears the minimum effect of 5.0% at alpha 0.05.

## Experiment

- Objective: minimize `ms`, minimum effect 5.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node bench/bench.js` (noisy), evaluator id `0c097ecdc418e332`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `correct == 1`
- Scope: `src/**`; protected: `.peiraloop/**`, `bench/**`, `test/**`, `package.json`
- Baseline: `35cc7e57b4`, ms = 44.11
- Sampling: looks at 6, 12, 24 interleaved blocks, alpha 0.05 per trial split across looks, futility 0.1

## Calibration

- Median evaluator run: 178.1 ms over 12 block(s)
- Smallest effect the last look accepts with about 80% power: +6.6%
- Baseline against itself: -0.7% (95% interval -4.0% to +3.2%)

## Budget

- Time: 2.5 min of 20 min (measured, active sessions only)
- Agent cost: $0.42 of $1.00 (estimated at list price by the runtime)
- Tokens: 472643 input (409971 cache reads), 12433 output, over 6 agent call(s) (measured)
- Verified improvement +915.4% for $0.42 and 2.5 min

## Trials

Outcomes: accepted 3, rejected 3.
6 candidate(s) reached a statistical decision; at alpha 0.05 each, the expected number of false accepts is at most 0.30. The confirmation above is the guard against them.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | accepted | +132.5% (+126.6%, +138.7%) | 6 | $0.06 | 16 s | Rewrite distance() with prefix/suffix trimming, a single Int32Array row and charCode comparisons, which cuts allocations and per-cell work. |
| t2 | accepted | +252.3% (+246.4%, +268.2%) | 6 | $0.09 | 34 s | Replace the O(n*m) DP row with the blocked bit-parallel Myers/Hyyro algorithm (32 cells per word), keeping prefix/suffix trimming. |
| t3 | rejected | +0.0% (-5.4%, +5.1%) | 12 | $0.06 | 22 s | Add a single-word fast path for m<=32 after trimming, with no carry buffers, to cut per-column overhead for short pairs. - improvement below minEffect |
| t4 | rejected | +1.2% (-2.5%, +3.3%) | 6 | $0.06 | 20 s | Replace bit-packed horizontal carry words with one byte per column (Uint8Array) and cache the longer string's char codes in a Uint16Array, so the inner loop drops the shift/xor/conditional carry updates and repeated charCodeAt calls across blocks. - improvement below minEffect |
| t5 | accepted | +22.8% (+9.7%, +30.7%) | 6 | $0.09 | 30 s | Switch to a column-outer, block-inner Myers/Hyyro loop. Vertical state lives in per-block arrays and horizontal carries pass through scalars. Peq is a compact per-block table indexed by a char-id map. This removes the bit-packed carry arrays and the per-cell shift, mask and xor work. |
| t6 | rejected | -0.2% (-3.5%, +1.4%) | 6 | $0.06 | 17 s | Load peqT[base+w] once per block into a local in the inner loop, instead of twice, to cut one typed-array load per block per column. - worse than the incumbent |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-014615-945f/<trial>`.
- Re-measure the best result: `peira reproduce best --run 20261201-014615-945f`.
- Create a branch at it (nothing is merged): `peira apply --run 20261201-014615-945f`.
- Evidence: `.peiraloop/runs/20261201-014615-945f/` (`trials.jsonl` has every raw sample in run order).
