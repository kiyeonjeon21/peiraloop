# Architecture

peiraloop answers one question per trial: is this change really better than the current best, by at least the amount the user cares about?
Everything that decides that is ordinary code.
The only model call is the agent that proposes the change.

## Components

```
plugin/
  bin/peira                 shell entry point (on the Bash PATH inside Claude Code)
  core/cli.mjs              commands: init, check, run, status, report, reproduce, apply, runs, preflight
  core/spec.mjs             spec defaults, validation, evaluator identity
  core/loop.mjs             the run: calibration, trials, stop rules, confirmation, resume
  core/measure.mjs          running the evaluator, guards and the interleaved comparison
  core/stats.mjs            the sequential signed-rank decision (pure functions)
  core/workspace.mjs        worktrees, candidate commits, admission, protected-file verification
  core/ledger.mjs           .peiraloop/ state, lock, environment fingerprint
  core/report.mjs           the run report
  core/tools.mjs            check, reproduce, apply
  core/brief.mjs            the prompt for one trial
  core/adapters/claude.mjs  one sandboxed `claude -p` session per trial
  core/adapters/command.mjs any program as the proposer
  skills/{init,run,status,report}/SKILL.md
  references/spec.md        the spec reference
```

Node 20 or newer, built-ins only, no dependencies.
Only `adapters/claude.mjs` knows about Claude Code.
The core runs the same from a terminal, from a skill, or from CI.

### Why not a native workflow

Areteloop and Kleosloop orchestrate with Claude Code's native workflow runtime.
That runtime forbids reading the clock, the filesystem and the shell, has no spend cap, and runs every agent in the user's session.
An experiment loop needs exactly those things: time budgets, measurement processes, git operations, and a spend cap on each agent call (see [Budgets and stop rules](#budgets-and-stop-rules) for how exact it is).
A plain CLI gets them without agent calls used as plumbing, and is portable to other agent runtimes.

## A run

```mermaid
flowchart TD
  S[peira run] --> V[validate spec, pin evaluator files, take lock]
  V --> C[calibrate: baseline vs itself]
  C -->|evaluator broken, guard fails,<br/>constraint violated, too noisy| F[failed, no agent call]
  C --> L{stop rule?}
  L -->|no| A[agent proposes one change<br/>in a sandboxed worktree]
  A --> M[commit to refs/peiraloop/run/tN]
  M --> AD{admit?}
  AD -->|empty, protected path,<br/>outside scope, duplicate| R1[invalid / duplicate]
  AD --> P[checkout in a measurement slot,<br/>verify evaluator files, prepare, guards]
  P --> X[interleaved blocks vs current best<br/>sequential looks]
  X --> D{decision}
  D -->|accept + constraints| B[new best]
  D -->|reject / inconclusive| N[record]
  R1 --> L
  B --> L
  N --> L
  L -->|yes| CF[confirm best vs baseline on fresh samples]
  CF --> E[report, release lock, remove worktrees]
```

### Calibration

Before any agent call, the baseline is measured against itself in both measurement slots: at least 12 interleaved blocks for a noisy evaluator, or three runs for a deterministic one.
This checks that the evaluator works in a fresh checkout, that guards pass, that the baseline satisfies every constraint, and that a deterministic evaluator really is deterministic.
For a noisy evaluator it also estimates the smallest effect the run can detect.
If that is more than twice `minEffect`, the run refuses to start unless `--allow-underpowered` is passed, because most trials would end inconclusive and the money would buy nothing.
A 99% check on the A/A difference warns if the two checkouts measure differently on identical code.

### One trial

1. **Propose.**
   The agent worktree is reset to the current best commit.
   The agent gets a compact brief: objective, rules, the one-line history of every trial with its outcome and interval, notes left by earlier trials, and the failure output of the last trial if it failed.
   It makes one change and returns `{status, hypothesis, rationale, notes}`.
2. **Commit.**
   peiraloop commits the worktree (not the agent) under `refs/peiraloop/<run>/<trial>`, with hooks and signing disabled.
3. **Admit.**
   A candidate that is empty, touches a protected path, changes anything outside scope, or has the same tree as an earlier candidate is never measured.
4. **Place.**
   The current best stays checked out and built in one measurement slot; the candidate goes into the other.
   Each checkout's protected files are verified blob by blob against the pinned set, then `prepare` runs, then the guards on the candidate.
5. **Measure.**
   Warmup runs, then blocks of one incumbent run and one candidate run in random order.
   Each block gives one difference on the decision scale: the log ratio for a relative `minEffect`, the plain difference for an absolute one.
6. **Decide** at each predeclared look (below).
7. **Record** one JSONL line with every raw sample in run order, and move `best` on accept.

Re-measuring the incumbent next to every candidate means a result never depends on a number taken at another time.
Drift in machine load, thermal state or background processes affects both sides of a block alike.

### The decision

For noisy evaluators, at each look `n` in `sampling.looks`:

- compute the Hodges-Lehmann estimate (the median of all pairwise averages of the block differences);
- compute its one-sided Wilcoxon signed-rank confidence bounds, exact up to 60 blocks and by normal approximation above;
- **accept** if the lower bound at level `1 - alpha/k` is above `minEffect`;
- **reject** if the upper bound at level `1 - futility/k` is below `minEffect`;
- otherwise continue, and at the last look report **inconclusive**.

`k` is the number of looks.
Splitting alpha evenly over the looks (Bonferroni) bounds the per-trial false-accept probability by alpha however early the trial stops.
The signed-rank procedure is distribution-free apart from symmetry of the differences, which the random order within each block makes reasonable, and a few outlier runs barely move it.

A first version used a paired t-test.
On the wordfreq example a 6-block calibration swung from +0.5% to -9.9% because of one slow run, so it was replaced before any real trial ran.

Simulated operating characteristics (5,000 trials each, looks 6/12/24, alpha 0.05, futility 0.1; `tests/stats.test.mjs` checks the false-accept and power bounds on every test run):

| True improvement | minEffect | Noise (sd of log ratio) | Accepted | Rejected | Inconclusive | Mean blocks |
|---|---|---|---|---|---|---|
| 0 | 0 | 5% | 3.8% | 6.8% | 89.4% | 22.8 |
| 0 | 0 | 3%, 15% of runs 8x noisier | 4.0% | 6.9% | 89.1% | 22.8 |
| 5% | 5% (boundary) | 5% | 3.9% | 7.6% | 88.5% | 22.8 |
| 0 | 5% | 2% | 0% | 100% | 0% | 6.0 |
| 7.5% | 5% | 3% | 95.2% | 0% | 4.8% | 14.9 |
| 10% | 5% | 3% | 100% | 0% | 0% | 7.7 |
| 10% | 5% | 3%, 10% of runs 8x noisier | 98.8% | 0% | 1.1% | 10.9 |
| 50% | 5% | 3% | 100% | 0% | 0% | 6.0 |

The cost of this rigor is visible in the first rows: with `minEffect` 0 and no real effect, most trials run all 24 blocks and end inconclusive.
That is the correct answer, and the reason the spec asks for a meaningful `minEffect`.

Deterministic evaluators skip all of this: one incumbent run and two candidate runs, and the comparison is exact.

### Many trials, one benchmark

Each trial bounds its own false-accept probability, but a run makes many trials against the same benchmark, and the agent sees the results.
The report states the expected number of false accepts (trials decided times alpha).
The guard against them is the **confirmation**: at the end, the final best is measured against the original baseline on `confirmBlocks` fresh blocks that played no part in choosing it.
The headline number in the report comes only from this confirmation.

This does not protect against overfitting the benchmark itself, where a change is real on the benchmark's inputs but does not generalize.
Guards that test other inputs help; a hidden holdout evaluator is planned (see [PLAN.md](PLAN.md)).

## Isolation

| Location | Who writes it | Contents |
|---|---|---|
| The user's working tree | nobody | only read; uncommitted changes are never part of a run and never touched |
| `.peiraloop/runs/` in it | peiraloop | evidence (ignored through `.git/info/exclude`) |
| `refs/peiraloop/<run>/*` | peiraloop | every candidate, the baseline and the best |
| `$TMPDIR/peiraloop/<repo>/<run>/agent` | the agent | a linked worktree at the current best |
| `.../slot-a`, `.../slot-b` | peiraloop | measurement checkouts, write-denied to the agent |

Worktrees are outside the repository so that the user's own tools (test runners, file watchers, search) never see them.
They are removed when a run ends and recreated on resume.
`PEIRALOOP_WORKDIR` moves them.

Only committed changes in scope are measured.
Ignored files the agent creates (for example a patched `node_modules`) stay in the agent worktree and never reach a measurement.

## Budgets and stop rules

Checked before each trial, in this order:

1. `maxTrials` reached;
2. `maxConsecutiveNonAccepts` trials in a row without an accept;
3. not enough time left for a minimal trial plus the confirmation;
4. less than $0.05 of the cost budget left (Claude adapter).

The agent can also end the run by answering `impossible`, and a broken incumbent measurement ends it with `evaluator_error`.
During measurement, time is checked between blocks, and a trial that runs out is recorded as `budget_cut`.

Each agent call gets `--max-budget-usd` equal to the smaller of `maxTrialCostUsd` and the remaining budget, and a timeout.
Its reported cost is added as soon as it returns, before anything else can fail.
The cap is enforced by Claude Code from its own list-price estimate, and the call in progress can exceed it slightly, so a run's total can end a little above `maxCostUsd`.
Trial counts are exact.
Time is measured by peiraloop and checked before each trial and between measurement blocks, and it bounds each agent call's timeout (never below one minute), so a run can overrun by the step in progress: an evaluator run, the guards, `prepare`, or an agent call started near the end.
The final confirmation runs on time reserved from the calibration's estimate, which can also be off.

## State and recovery

`run.json` is rewritten atomically.
`trials.jsonl` is append-only, one line per finished trial.
`current.json` marks the trial in flight and its phase.

- **SIGINT or SIGTERM:** child process groups are killed, the run is marked `interrupted`, and the lock is released.
- **SIGKILL or a crash:** the lock is stale (its process is gone) and is taken over by the next run.
- **Resume** (`peira run --resume`): the in-flight trial is recorded as `interrupted`, charged at its cap if the agent call was in progress, its worktrees are removed, a new session starts, and the loop continues.
  The environment fingerprint is compared with the last session's and changes are reported.

Time budgets count active sessions only.

## Trade-offs and open questions

- **A fresh agent session per trial.**
  Each trial re-reads the code it needs.
  That costs input tokens (mostly cache reads in practice), but it keeps every trial's context small and independent, and it is what makes a budget per call possible.
  The benchmarks measure whether it is worth it.
- **One objective.**
  Multiple objectives are handled as one objective plus constraints.
  Pareto search is not implemented.
- **Sequential trials.**
  No parallel trials: two measurements on one machine at once would contend for the same resources and bias each other.
- **In-process metrics can be faked.**
  An evaluator that imports the code under test can be manipulated by it, for example by patching the timer.
  The externally timed `wall_ms` is the fallback, and [SECURITY.md](SECURITY.md) states the limit.
