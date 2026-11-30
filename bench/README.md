# Comparative benchmark

Compares peiraloop with simpler ways of letting an agent optimize code, under the same task, model and budget.
Methodology and results: [docs/BENCHMARKS.md](../docs/BENCHMARKS.md).

## Arms

| Arm | Implementation |
|---|---|
| `one-shot` | One Claude Code session with a plain task prompt, the whole $1.00 budget and up to 120 turns (`armOneShot` in `lib.mjs`) |
| `naive-loop` | Up to 6 sessions; after each, the guards and one evaluator run in the agent's own directory; the change is kept if the number is better, otherwise reverted (`armNaiveLoop`) |
| `peiraloop` | `peira run` with the task's spec (`armPeiraloop`) |
| `optuna` | Optuna 5.1 TPE, 150 evaluations, no model (`armOptuna`, `optuna_batching.py`); batching task only |

Every agent call in every arm is the same `claude -p` call from `plugin/core/adapters/claude.mjs`: same model (`sonnet`), tools, sandbox and per-call budget.
The arms differ only in prompt, loop and how they decide what to keep.
Limits for all agent arms: $1.00 total, at most $0.35 per call (except one-shot), 6 calls.

## Tasks

| Task | Kind | What it tests |
|---|---|---|
| `wordfreq` (examples/) | noisy, large headroom | an easy speed-up |
| `compact-encoding` (examples/) | deterministic, large headroom | an easy size reduction |
| `sha-digest` (tasks/) | noisy, no real headroom | false improvements: the work is native SHA-256 |
| `levenshtein` (tasks/) | noisy, algorithmic headroom | harder optimization where subtle bugs are easy |
| `batching` (tasks/) | deterministic, numeric knobs only | agents against a classical optimizer |

## The shared final measurement

Every arm's final commit goes through `finalMeasure` in `lib.mjs`:

1. admission against the spec's scope and protected paths;
2. the protected files are compared with the baseline's (and restored before measuring if they differ);
3. the guards;
4. a hidden holdout check from `holdout/` that no arm sees: correctness on other inputs, and for some tasks a value on a different workload;
5. 24 interleaved blocks against the baseline (one run each for deterministic tasks), decided with peiraloop's own statistics.

"Verified" requires all of these.
A "false improvement" is a run whose arm claims an improvement that the final measurement does not verify.
What each arm claims: one-shot, that it changed the code; naive-loop, that it kept at least one change; peiraloop, a confirmed result; Optuna, a better configuration.

## Running it

```
node bench/run.mjs bench/results/<date> 3 20     # 3 repetitions, stop at $20 of agent spend
node bench/summarize.mjs bench/results/<date>    # tables for docs/BENCHMARKS.md
```

Runs are sequential, because parallel runs would compete for the machine and bias each other's measurements.
`run.mjs` is resumable and skips finished entries.
Each result directory keeps `results.jsonl`, the final diff of every run in `diffs/`, and peiraloop's full evidence in `evidence/`.

To check the harness without spending anything, point it at the fake agent:

```
PEIRALOOP_CLAUDE_BIN=$PWD/tests/fixtures/fake-claude.mjs node bench/run.mjs /tmp/bench-dry 1 100
```
