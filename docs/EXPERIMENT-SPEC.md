# Experiment spec and evaluator contract

The field-by-field reference is [`plugin/references/spec.md`](../plugin/references/spec.md).
It ships inside the plugin so that `/peiraloop:init` can read it, and it is the only copy.
This page is about writing a spec and an evaluator that deserve trust.

## The six concepts

| Concept | Spec field | Question it answers |
|---|---|---|
| Objective | `objective` | What should improve, in which direction, and by how much at least? |
| Evaluator | `evaluator`, `protected` | How is it measured, and which files define the measurement? |
| Constraints | `guards`, `constraints` | What must stay true? |
| Search space | `scope` | What may the agent change? |
| Budget | `budget` | How many trials, minutes and dollars? |
| Termination | `budget.maxConsecutiveNonAccepts`, `sampling` | When is it not worth continuing, and when is a single trial decided? |

The user's request in the project vision maps like this:

> Improve the throughput of this Rust-based inference gateway while keeping p99 latency below 100 milliseconds, passing all existing tests, and maintaining correctness. You have a maximum experimentation budget of two hours and ten dollars.

```json
{
  "objective": { "metric": "rps", "direction": "maximize", "minEffect": { "relative": 0.03 } },
  "evaluator": { "command": "./bench/load.sh", "kind": "noisy", "prepare": "cargo build --release", "timeoutSec": 120 },
  "guards": [{ "name": "tests", "command": "cargo test --release", "timeoutSec": 900 }],
  "constraints": [{ "metric": "p99_ms", "op": "<", "value": 100 }],
  "scope": ["src/**"],
  "protected": ["bench/**", "tests/**", "Cargo.toml", "Cargo.lock"],
  "budget": { "maxTrials": 20, "maxMinutes": 120, "maxCostUsd": 10, "maxTrialCostUsd": 1, "maxConsecutiveNonAccepts": 6 }
}
```

## Writing a trustworthy evaluator

1. **Measure the thing, not a proxy the agent can satisfy cheaply.**
   If the goal is throughput under realistic load, measure that, not a microbenchmark of one function.
2. **Check correctness inside the evaluator when you can.**
   Emit a `correct` metric and constrain it to 1, so a fast wrong answer is rejected even if the tests miss it.
3. **Keep correctness checks independent of the benchmark inputs.**
   Guards that run on other inputs catch changes that special-case the benchmark.
4. **Time from outside when the code under test could interfere.**
   `wall_ms` is always available; or run the code under test in a child process and time it from the parent.
5. **Make one run short and stable.**
   A run of 0.1 to 10 seconds with a few percent of noise gives decisions in minutes.
   Fix seeds, pin input data, avoid the network, and do the expensive setup in `prepare`, not in the timed command.
6. **Protect everything the evaluator reads**, including data files and the dependency lockfile.
7. **Run `peira check --calibrate`** and read the smallest detectable effect.
   Before the spec and evaluator are committed, add `--include-uncommitted` to check a snapshot of the working tree; nothing is committed, and `peira run` still needs them committed.
   If it is far above `minEffect`, reduce noise before spending money: longer runs, more repetitions inside one run, a quieter machine, or more `sampling.looks`.

## Noisy or deterministic

| | deterministic | noisy |
|---|---|---|
| Use for | sizes, counts, token counts from a fixed input, scores of deterministic code | time, throughput, memory, anything with run-to-run variance |
| Runs per trial | 3 | 2 per block, 12 to 48 plus warmup |
| Decision | exact comparison against `minEffect` | sequential signed-rank bound, see [ARCHITECTURE.md](ARCHITECTURE.md#the-decision) |
| Fails when | two runs of the same candidate differ | the baseline's own noise hides `minEffect` |

LLM-judged quality is noisy, not deterministic, even at temperature 0, and it is not an objective measurement.
If you use one, say so in the spec's `description`, keep it out of `objective` if you can, and use it as a constraint with a wide margin.

## Changing the evaluator

Anything that changes what "better" means changes the evaluator id: the objective, the evaluator command and its settings, guards, constraints, the sampling plan, or the content of any protected file.
A new run with a different evaluator id is refused until it is started with `--new-evaluator`, and results are never compared across evaluator ids.
To change the evaluator mid-experiment, finish or abandon the current run, commit the change, and start a new run with the flag.
The new run measures its own baseline.
