# peiraloop run 20261201-022538-2a8a

Status: **finished** (stopped: agent_gave_up).

## Result

No trial was accepted. The baseline (40.35) remains the best verified result.

## Experiment

- Objective: minimize `ms`, minimum effect 5.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node bench/bench.js` (noisy), evaluator id `32cc65326facbf7f`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `correct == 1`
- Scope: `src/**`; protected: `.peiraloop/**`, `bench/**`, `test/**`, `package.json`
- Baseline: `2f912b3dff`, ms = 40.35
- Sampling: looks at 6, 12, 24 interleaved blocks, alpha 0.05 per trial split across looks, futility 0.1

## Calibration

- Median evaluator run: 134.6 ms over 12 block(s)
- Smallest effect the last look accepts with about 80% power: +5.2%
- Baseline against itself: -0.0% (95% interval -1.0% to +0.2%)

## Budget

- Time: 16 s of 20 min (measured, active sessions only)
- Agent cost: $0.05 of $1.00 (estimated at list price by the runtime)
- Tokens: 56980 input (47925 cache reads), 824 output, over 1 agent call(s) (measured)

## Trials

Outcomes: gave_up 1.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | gave_up | - | - | $0.05 | 12 s | No change made: digest() already runs at native OpenSSL speed (about 3.3 GB/s), so a 5% gain isn't reachable inside src/. - src/checksum.js is a single call to createHash('sha256').update(buffer).digest('hex'). SHA-256 is inherently sequential, so splitting the buffer across threads can't produce th |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-022538-2a8a/<trial>`.
- Evidence: `.peiraloop/runs/20261201-022538-2a8a/` (`trials.jsonl` has every raw sample in run order).
