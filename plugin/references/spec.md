# Experiment spec reference

An experiment is one JSON file, `.peiraloop/spec.json`, in the repository being optimized.
`peira check` validates it, and the code in `plugin/core/spec.mjs` is the authority on defaults and limits.
This page describes every field.

## Example

```json
{
  "specVersion": 1,
  "name": "wordfreq-speed",
  "objective": { "metric": "ms", "direction": "minimize", "minEffect": { "relative": 0.05 } },
  "evaluator": { "command": "node bench/bench.js", "kind": "noisy", "timeoutSec": 60, "warmup": 1, "prepare": null },
  "guards": [{ "name": "tests", "command": "node --test 'test/*.test.js'" }],
  "constraints": [{ "metric": "correct", "op": "==", "value": 1 }],
  "scope": ["src/**"],
  "protected": ["bench/**", "test/**", "package.json"],
  "budget": { "maxTrials": 10, "maxMinutes": 60, "maxCostUsd": 5, "maxTrialCostUsd": 1, "maxConsecutiveNonAccepts": 5 },
  "sampling": { "looks": [6, 12, 24], "alpha": 0.05, "futility": 0.1 },
  "agent": { "adapter": "claude", "model": "sonnet", "instructions": "" }
}
```

## Fields

### objective (required)

- `metric`: the name of the metric to improve, as printed by the evaluator.
- `direction`: `minimize` or `maximize`.
- `minEffect`: the smallest improvement worth keeping, either `{"relative": r}` or `{"absolute": a}`.
  A relative effect compares ratios: for `minimize`, `0.05` means the candidate's value is at most the incumbent's divided by 1.05.
  A relative effect needs a metric that is always positive.
  `0` accepts any improvement that can be shown at all, which for a noisy metric usually means many inconclusive trials.

### evaluator (required)

- `command`: a shell command run in the root of a fresh checkout of the code being measured.
- `kind`: `noisy` (default) or `deterministic`.
  Use `deterministic` only when the same code always produces the same number, such as a size or a count.
  A deterministic evaluator is run once for the incumbent and twice for the candidate; if the two candidate runs differ, the trial ends with `evaluator_error`.
- `timeoutSec` (default 600): a run that takes longer is killed with its whole process group.
- `warmup` (default 1): runs per side before measuring, for noisy evaluators; their results are recorded but not used.
- `prepare` (default none): a command run after each checkout, before anything is measured, for example `npm ci` or `cargo build --release`.
  Checkouts are fresh clones of committed code: ignored files such as `node_modules` or build output exist only if `prepare` creates them.
  They are kept between trials in the same checkout, so incremental builds stay fast.
- `prepareTimeoutSec` (default 1800).
- `env` (default `{}`): extra environment variables for the evaluator, guards and `prepare`.

### Evaluator output contract

The evaluator prints one JSON object as its **last** line on stdout that starts with `{` and has a `metrics` object:

```
{"metrics": {"ms": 41.7, "correct": 1}}
```

- Other output before it is ignored, so logging is fine.
- Only finite numbers are kept.
- peiraloop adds `wall_ms`, the wall-clock time of the whole command measured from outside the process.
- A non-zero exit, a timeout, no metrics line, or a missing objective metric is a failed run.
  When the incumbent's run fails, the evaluator is broken and the run stops with `evaluator_error`.
  When only the candidate's run fails, the candidate is rejected.

### guards (default none)

Commands that must exit 0 on a candidate before it is measured, typically the test suite: `{"name": "tests", "command": "...", "timeoutSec": 300}`.
They run once per candidate, in its measurement checkout.
They must pass on the baseline, or the run does not start.

### constraints (default none)

Limits on other metrics: `{"metric": "p99_ms", "op": "<=", "value": 100}`, with `op` one of `<`, `<=`, `>`, `>=`, `==`, `!=`.
A constraint is checked against the median of the candidate's runs in the trial.
A candidate that would otherwise be accepted but violates a constraint is rejected.
The baseline must satisfy every constraint.

### scope (required) and protected

Path patterns relative to the repository root: `**` matches any number of directories, `*` anything within one path segment, `?` one character, and a plain path also matches everything below it.

- `scope`: the only paths a candidate may change. A candidate that changes anything else is `invalid` and is never measured.
- `protected`: paths a candidate must never change. Protected wins over scope.
  These files are pinned: their content at the commit the run started from is part of the evaluator identity, and every measured checkout is verified against it.
  Always protected, whatever the spec says: `.peiraloop/**`, `.claude/**`, `.mcp.json`, `.gitmodules`, `CLAUDE.md`, `AGENTS.md`.

Protect the benchmark and its data, the tests, and dependency manifests.

### budget

| Field | Default | Meaning |
|---|---|---|
| `maxTrials` | 10 | trials per run |
| `maxMinutes` | 60 | active wall-clock minutes, summed over sessions if the run is resumed |
| `maxCostUsd` | 5 | total agent spend, as estimated by the agent runtime |
| `maxTrialCostUsd` | 1 | the cap passed to each agent call |
| `maxConsecutiveNonAccepts` | 5 | stop after this many trials in a row without an accept |

Time is measured by peiraloop.
A trial is not started when the remaining time cannot fit it plus the final confirmation, estimated from the calibration.
Cost is read from each agent call's result; a call whose cost is unknown (killed or crashed) is charged at its cap.
The Claude Code cap (`--max-budget-usd`) can be exceeded slightly by the call in progress, and its dollar figures are list-price estimates, so the cost budget is enforced up to that accuracy.

### sampling (noisy evaluators)

- `looks` (default `[6, 12, 24]`): the block counts at which the comparison may stop. One block is one incumbent run and one candidate run, in random order.
- `alpha` (default 0.05): the chance of accepting a candidate whose true improvement is not above `minEffect`, per trial, split evenly across the looks.
- `futility` (default 0.1): the matching level for rejecting early, split the same way. Larger stops hopeless candidates sooner and misses more borderline ones.
- `confirmBlocks` (default the last look): blocks for the final confirmation of the best result against the baseline.

The decision uses the Wilcoxon signed-rank bound on the Hodges-Lehmann estimate of the improvement per block, which a few outlier runs cannot swing.
A candidate is accepted when the lower bound is above `minEffect`, rejected when the upper bound is below it, and otherwise measured further; at the last look it is `inconclusive`.
At least 6 blocks are needed to accept at the default alpha with three looks.

### agent

- `adapter`: `claude` (default) runs one headless Claude Code session per trial; `command` runs any program as the proposer.
- `model`, `effort`: passed to Claude Code (`--model`, `--effort`); `null` uses its defaults.
- `maxTurns` (default 60), `timeoutMin` (default 30): limits per trial.
- `allowedDomains` (default none): hosts that shell commands in the agent's sandbox may reach. Empty means no network.
- `instructions`: context for the agent, such as where the hot path is or what not to try.
- `command`: the proposer for the `command` adapter. It runs in the agent worktree with `PEIRALOOP_TRIAL` and `PEIRALOOP_BRIEF` (a JSON file with the prompt and history) set, edits files, and prints `{"status": "changed" | "abandoned" | "no_idea" | "impossible", "hypothesis": "...", "rationale": "..."}` as its last line. With `abandoned` (an idea it tried and measured as not better itself) it may add `"selfMeasured": {"incumbent": n, "candidate": n}`. It is not sandboxed by peiraloop.

## What changes the evaluator identity

The evaluator id is a hash of the objective, the evaluator command, kind, warmup, `prepare` and `env`, the guard commands, the constraints, the sampling plan, and the content of every protected file.
Budget and agent settings do not change it.
A new run whose evaluator id differs from the previous run's is refused unless started with `--new-evaluator`, and results are never compared across evaluator ids.
