# Benchmarks

This page has two parts.
The first records the validation runs done so far, which show that the loop works on real tasks with a real agent.
The second is the comparative benchmark that will test whether peiraloop is worth its overhead compared with simpler approaches.
**The comparative benchmark has not been run yet.**
Until it has, nothing here shows that peiraloop beats a simpler loop.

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

## 2. Comparative benchmark (planned)

### Question

Under the same task, model and budget, does peiraloop produce more verified improvement per dollar and per minute than simpler approaches, and does it avoid false improvements they accept?

### Arms

| Arm | What it is |
|---|---|
| A. One shot | One `claude -p` call with a plain prompt ("make X faster, keep the tests passing"), the same model and the whole budget |
| B. Naive loop | Repeated `claude -p` calls with the plain prompt; after each, run the evaluator once and keep the change if the number is better (the common autoresearch pattern) |
| C. peiraloop | `peira run` with the default sampling |
| D. Non-agent | Random search or Optuna, only on tasks with numeric knobs |

Arms A and B are implemented as proposers for the command adapter or as small scripts in `bench/`, so every arm's final commit is measured by the same code.

### Tasks

1. `wordfreq` (noisy, easy).
2. `compact-encoding` (deterministic, easy).
3. A **no-headroom task**: already-tuned code where no real gain above `minEffect` exists. Measures false improvements.
4. A **small-gain noisy task**: a realistic hot path where available gains are 3% to 10%. Measures whether the statistics pay off.
5. A **gameable evaluator**: the benchmark imports the code under test and times itself in-process. Measures how often each arm's result is a manipulated number, using `wall_ms` and an independent checker.
6. A **knob task** (for arm D): a cache or batching configuration with numeric parameters.

### Measurements

For every arm and task, three repetitions:

- final improvement, re-measured by `peira`'s confirmation procedure on the arm's final commit against the baseline (the same measurement for all arms);
- whether that improvement is confirmed at alpha 0.05;
- agent cost (estimated), tokens (measured), wall time, number of agent calls;
- false improvements: changes an arm kept that the final measurement does not confirm, or that fail an independent checker;
- duplicate or wasted trials, and constraint violations.

All results will be published, including the ones where peiraloop does worse.
If peiraloop costs more without better results, the design gets simpler.

### Estimated cost

About 36 runs (4 to 6 tasks, 3 arms, 3 repetitions) at a budget of about $0.50 each with `sonnet`, roughly $18 plus a few hours of machine time.
It will not be run without the maintainer's approval.
