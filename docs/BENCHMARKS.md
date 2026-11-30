# Benchmarks

This page has two parts.
The first records validation runs, which show that the loop works on real tasks with a real agent.
The second is a comparative benchmark against simpler approaches under the same task, model and budget.
In short: peiraloop was the only agent approach with no false improvements, it did not find bigger improvements than a simple loop, and a single agent session was about five times cheaper and nearly as good on the easy tasks.

## 1. Validation runs (2026-12-01)

Environment: Apple M5 (10 cores, 32 GB), macOS (Darwin 25.6.0), Node v24.21.0, Claude Code 2.1.332, agent model `sonnet` (served as `claude-sonnet-5-5`), default sampling (looks 6/12/24, alpha 0.05).
Each example was copied into a fresh repository with `examples/setup.sh` and run with `peira run`.
Costs are Claude Code's list-price estimates; tokens and times are measured.

| Example | Kind | Trials | Outcomes | Baseline | Best (confirmed) | Confirmed improvement | Agent cost | Wall time | Tokens in / cache read / out |
|---|---|---|---|---|---|---|---|---|---|
| `wordfreq` (minimize ms) | noisy | 3 | 3 accepted | 79.6 ms | 7.22 ms | 11.1x (95% interval 10.95x to 11.28x) | $0.18 | 54 s | 32k / 148k / 3.9k |
| `compact-encoding` (minimize bytes) | deterministic | 4 | 4 accepted | 324,531 B | 8,429 B | 38.5x (exact) | $0.34 | 1.8 min | 49k / 314k / 10.9k |

"Tokens in" counts uncached input plus cache writes.

What the agent did:

- **wordfreq:** replaced a linear search with a `Map` (3.2x), then a char-code tokenizer with an ASCII fast path (2.7x more), then slicing words instead of concatenating characters (1.28x more).
  Every trial was decided at the first look (6 blocks).
  `peira reproduce best` and `peira reproduce t2` both held on fresh measurements.
- **compact-encoding:** replaced JSON with a binary format with a sensor dictionary and zigzag varints (15.5x), then offset timestamp deltas, then encoded the sensor sequence as a start and stride when it is cyclic, then packed fields into one mixed-radix number with temperature prediction.

### Observations

- **Each trial cost $0.05 to $0.12 and took 12 to 46 seconds of agent time.**
  Most input was cache reads; a fresh session per trial re-reads little beyond the brief and the file in scope.
- **Benchmark structure gets exploited.**
  The third encoding trial detects the synthetic data's cyclic sensor pattern.
  The codec falls back correctly on unstructured data (checked separately: random sensors, timestamps and temperatures round-trip, at 8.9x smaller than JSON), so this is legitimate compression of a regularity, not a broken result.
  But the example's tests shared that pattern, so they could not have caught a codec that only worked on it.
  A random-data round-trip test was added to the example afterwards.
  This is the overfitting limit described in [SECURITY.md](SECURITY.md): guards must test inputs the benchmark does not use.
- **These examples are easy.**
  Both baselines are deliberately naive, so every trial succeeded.
  They show the mechanics, not the value of the statistics; a hard task with small, noisy gains is what the comparative benchmark needs.

### Scripted runs

The integration tests (`tests/run.test.mjs`) run the full loop with a scripted proposer on every test run.
They cover every outcome, interruption and resume (SIGTERM and SIGKILL), budget exhaustion, broken evaluators, evaluator changes, cost accounting through a fake `claude` binary, and that the user's working tree, uncommitted changes and branches are byte-identical after a run.

## 2. Comparative benchmark (2026-12-01)

### Question

Under the same task, model and budget, does peiraloop produce more verified improvement per dollar than simpler approaches, and does it avoid false improvements they accept?

### Setup

Harness, arms and tasks: [bench/README.md](../bench/README.md).
Raw results, every final diff and peiraloop's full evidence: [bench/results/2026-12-01/](../bench/results/2026-12-01/).

- Arms: **one-shot** (one Claude Code session with a plain task prompt), **naive loop** (up to 6 sessions, one evaluator run after each, keep if the number is better), **peiraloop**, and **Optuna** (TPE, 150 evaluations, tuning task only).
- Every agent call in every arm is the same sandboxed `claude -p` call with `sonnet`; agent arms get $1.00 in total.
- Tasks: `wordfreq`, `compact-encoding`, `sha-digest` (native SHA-256, no real headroom), `levenshtein` (algorithmic headroom), `batching` (numeric knobs only).
- Every arm's final commit goes through one shared final measurement: scope and protected-file checks, the guards, a **hidden holdout** no arm sees, and 24 interleaved blocks against the baseline.
  "Verified" requires all of them.
  A **false improvement** is a run that claims an improvement the final measurement does not verify.
- 3 repetitions, 48 runs in total, run one at a time on the machine from section 1.
  Total agent spend: $10.41 (estimated).

### Results by task

Final result is the shared measurement of the arm's final commit against the baseline (median of 3, then each run).

| Task | Arm | Verified | False improvements | Final result vs baseline | Cost (mean) | Agent calls (mean) | Time (mean) |
|---|---|---|---|---|---|---|---|
| wordfreq | one-shot | 3/3 | 0 | 11.46x (11.38, 11.56, 11.46) | $0.05 | 1.0 | 12 s |
| wordfreq | naive loop | 3/3 | 0 | 12.85x (14.48, 11.51, 12.85) | $0.28 | 6.0 | 78 s |
| wordfreq | peiraloop | 3/3 | 0 | 13.13x (13.13, 14.07, 12.70) | $0.32 | 6.0 | 98 s |
| compact-encoding | one-shot | 2/3 | 1 | 36.47x (36.55, 36.47, 32.12) | $0.08 | 1.0 | 24 s |
| compact-encoding | naive loop | 1/3 | 2 | 39.33x (39.88, 39.33, 38.93) | $0.40 | 6.0 | 125 s |
| compact-encoding | peiraloop | 3/3 | 0 | 39.09x (39.51, 39.09, 38.82) | $0.52 | 6.0 | 170 s |
| sha-digest | one-shot | 0/3, none claimed | 0 | 1.00x | $0.05 | 1.0 | 14 s |
| sha-digest | naive loop | 0/3, 2 claimed | 2 | 1.00x | $0.21 | 6.0 | 93 s |
| sha-digest | peiraloop | 0/3, none claimed | 0 | 1.00x | $0.08 | 2.0 | 22 s |
| levenshtein | one-shot | 3/3 | 0 | 2.35x (7.05, 1.58, 2.35) | $0.06 | 1.0 | 17 s |
| levenshtein | naive loop | 3/3 | 0 | 15.63x (15.63, 16.03, 14.84) | $0.36 | 6.0 | 108 s |
| levenshtein | peiraloop | 3/3 | 0 | 13.31x (10.24, 13.88, 13.31) | $0.43 | 6.0 | 154 s |
| batching | one-shot | 3/3 | 0 | 6.44x (6.35, 6.44, 6.44) | $0.07 | 1.0 | 21 s |
| batching | naive loop | 3/3 | 0 | 6.48x (6.51, 6.48, 6.48) | $0.30 | 6.0 | 78 s |
| batching | peiraloop | 3/3 | 0 | 6.35x (6.44, 6.35, 6.35) | $0.27 | 5.3 | 69 s |
| batching | Optuna | 3/3 | 0 | 6.18x (6.29, 6.12, 6.18) | $0.00 | 0 | 8 s |

### Results by arm

| Arm | Runs | Verified | False improvements | Total cost | Cost per verified run |
|---|---|---|---|---|---|
| one-shot | 15 | 11 | 1 | $0.93 | $0.08 |
| naive loop | 15 | 10 | 4 | $4.62 | $0.46 |
| peiraloop | 15 | 12 | 0 | $4.85 | $0.40 |
| Optuna | 3 | 3 | 0 | $0.00 | $0.00 |

The 3 peiraloop runs that are not verified are the `sha-digest` runs, where there was nothing to find and peiraloop claimed nothing.

### The false improvements

- **Noise kept as progress (naive loop, `sha-digest`, 2 of 3 runs).**
  One evaluator run measured 40.3 ms against a 44.7 ms baseline, and the change was kept.
  Re-measured over 24 interleaved blocks, it is -0.2%.
  peiraloop rejected or never proposed such changes, and stopped after 2 calls on average, spending $0.08 instead of $0.21.
- **Correctness bugs the tests missed (`compact-encoding`: naive loop 2 of 3, one-shot 1 of 3).**
  The codecs fail to round-trip extreme but valid values in the hidden holdout (the largest JavaScript timestamp, -273.15 degrees).
  The task's own tests did not cover them, so every arm's guard passed.
  All 3 peiraloop codecs passed the holdout.
  peiraloop never saw the holdout either, so this may be chance at this sample size; it is not evidence that peiraloop catches bugs the guards miss.

### What the results say

- **Integrity: peiraloop is the only agent arm with no false improvements** (0 of 15, against 4 for the naive loop and 1 for one-shot).
  Every improvement it reported was verified by the independent measurement.
- **Size of the improvement: peiraloop is not better than the naive loop.**
  Medians are within noise of each other on `wordfreq`, `compact-encoding` and `batching`, and the naive loop did better on `levenshtein` (15.6x against 13.3x).
  The statistics prevent false claims; they do not find bigger gains.
- **Cost: one-shot is about five times cheaper and nearly as good on easy tasks.**
  On four of five tasks a single session got most of the gain for $0.05 to $0.08.
  On `levenshtein`, the hardest task, it was unreliable (1.6x to 7.1x, against 10x to 16x for the loops).
  peiraloop cost about the same as the naive loop overall, less where there was nothing to find, and more where it measured more.
- **Pure parameter tuning: Optuna is the right tool.**
  It reached 6.2x for $0 in 8 seconds; the agents reached 6.35x to 6.5x for $0.07 to $0.30, by reasoning about the queue and running the simulator themselves.
- **Benchmark overfitting is real and measurable.**
  On `compact-encoding`, results of 39x on the benchmark data are 15x on the differently structured holdout data, for every arm.
  One peiraloop run reached 38.8x on the benchmark but only 9.7x on the holdout.

### Limits of this benchmark

- 3 repetitions, one machine, one model; the differences in improvement size are mostly within the spread of repetitions.
- The tasks are small and three have very naive baselines.
- "Claimed" means different things per arm (see [bench/README.md](../bench/README.md)), because each arm reports differently.
- The one-shot arm ran with more turns (120) in a single session; the loops ran 6 sessions of up to 40.

### What changes because of it

- peiraloop's case is **integrity and cheap no-headroom detection**, not bigger improvements.
  The README and [POSITION.md](POSITION.md) now say so.
- A one-shot session reaches most of the gain cheaply.
  A promising follow-up is to let peiraloop's first trial make the largest change it can, rather than one focused change, and measure it like any other.
  It is a hypothesis to test with this same harness, not a change made here ([PLAN.md](PLAN.md)).
- Guards need inputs beyond the benchmark's; the `compact-encoding` example's tests miss extreme values, and the holdout showed it.
