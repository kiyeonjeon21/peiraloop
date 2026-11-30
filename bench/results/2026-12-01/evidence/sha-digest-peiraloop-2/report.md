# peiraloop run 20261201-020311-a503

Status: **finished** (stopped: agent_gave_up).

## Result

No trial was accepted. The baseline (40.43) remains the best verified result.

## Experiment

- Objective: minimize `ms`, minimum effect 5.0%
- Improvements are relative and positive is better: incumbent / candidate - 1, so +100% means half the value. Estimates are Hodges-Lehmann medians of paired differences.
- Evaluator: `node bench/bench.js` (noisy), evaluator id `32cc65326facbf7f`
- Guards: `node --test 'test/*.test.js'`
- Constraints: `correct == 1`
- Scope: `src/**`; protected: `.peiraloop/**`, `bench/**`, `test/**`, `package.json`
- Baseline: `c6c168fd2d`, ms = 40.43
- Sampling: looks at 6, 12, 24 interleaved blocks, alpha 0.05 per trial split across looks, futility 0.1

## Calibration

- Median evaluator run: 133.8 ms over 12 block(s)
- Smallest effect the last look accepts with about 80% power: +5.3%
- Baseline against itself: -0.2% (95% interval -3.0% to +0.3%)

## Budget

- Time: 34 s of 20 min (measured, active sessions only)
- Agent cost: $0.14 of $1.00 (estimated at list price by the runtime)
- Tokens: 140645 input (112301 cache reads), 1986 output, over 4 agent call(s) (measured)

## Trials

Outcomes: no_change 3, gave_up 1.

| Trial | Outcome | Improvement (95% CI) | Blocks | Cost | Time | Hypothesis / reason |
|---|---|---|---|---|---|---|
| t1 | no_change | - | - | $0.04 | 9 s | No change made. The digest is already a single OpenSSL SHA-256 update call. - agent had no worthwhile idea |
| t2 | no_change | - | - | $0.03 | 7 s | No change made. - agent had no worthwhile idea |
| t3 | no_change | - | - | $0.03 | 7 s | No change made. - agent had no worthwhile idea |
| t4 | gave_up | - | - | $0.04 | 8 s | No change made. - The benchmark digests 128 MiB in about 40 ms, which is roughly 3.3 GB/s. That is hardware SHA-256 speed through OpenSSL, and one SHA-256 stream can't be parallelized. The code is already a single update call, so there is nothing left to cut inside src/. I did not try crypto.hash. I |

## Reproduce and apply

- Every candidate is a commit: `git log refs/peiraloop/20261201-020311-a503/<trial>`.
- Evidence: `.peiraloop/runs/20261201-020311-a503/` (`trials.jsonl` has every raw sample in run order).
