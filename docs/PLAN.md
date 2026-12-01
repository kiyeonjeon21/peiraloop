# Plan

Status as of 2026-12-01.

## Done (v0.1.0)

- Research of sibling projects, prior art and Claude Code capabilities ([RESEARCH.md](RESEARCH.md)).
- Core CLI: spec validation, calibration, sandboxed agent trials, admission, interleaved sequential measurement, verdicts, evidence ledger, confirmation, report, status, reproduce, apply, resume.
- Claude Code plugin with four skills: `init`, `run`, `status`, `report`.
- Two examples, one noisy and one deterministic.
- 35 tests: statistics with simulated false-accept and power checks, spec and admission rules, and end-to-end runs of the real CLI.
- Validation runs with a real agent on both examples ([BENCHMARKS.md](BENCHMARKS.md#1-validation-runs-2026-12-01)).
- A live sandbox check against a real Claude Code session (`npm run test:live`), passing on macOS.
- A comparative benchmark: 48 runs over 5 tasks against a single session, a simple loop and Optuna, $10.41 of agent spend ([BENCHMARKS.md](BENCHMARKS.md#2-comparative-benchmark-2026-12-01)).

## MVP acceptance criteria

| # | Criterion | Status |
|---|---|---|
| 1 | `init`, `check`, `run`, `status`, `report`, `reproduce`, `apply` work end to end on a noisy and a deterministic example | Met for the CLI, with a real agent. Of the skills, `status` and `init` (headless, from a goal to a calibrated spec) have been run in a live Claude Code session; `run` and `report` still need a live walkthrough |
| 2 | Simulated false-accept rate at or below alpha with no real effect; power reported | Met: 3.8% to 4.0% at alpha 0.05; power table in [ARCHITECTURE.md](ARCHITECTURE.md#the-decision) |
| 3 | A candidate that edits a protected file, leaves scope or repeats a tree is never measured | Met, tested |
| 4 | Killing the process mid-trial and resuming gives a consistent ledger and no leftover worktrees | Met for SIGTERM and SIGKILL, tested |
| 5 | Budget exhaustion stops the run and still produces the confirmation and report | Met for trials, time and cost, tested |
| 6 | A broken evaluator is an evaluator error and costs no trial | Met, tested |
| 7 | The user's working tree is byte-identical before and after a run, with uncommitted changes | Met, tested |
| 8 | Exactly one agent call per trial | Met, tested and recorded in the ledger |
| 9 | `npm run check` passes | Met |

## Next, in order

1. **Test a larger first trial.**
   In the benchmark a single agent session got most of the gain for a fifth of the cost ([BENCHMARKS.md](BENCHMARKS.md#what-the-results-say)).
   Hypothesis: letting the first trial make the largest change it can, measured like any other, cuts cost on easy tasks without losing the integrity of the verdicts.
   Test it with `bench/` before changing the default.
2. **Run the live sandbox check on Linux** (`npm run test:live`); it has passed on macOS only.
3. **A plugin icon** before any submission to the Claude plugin directory (the validator warns that none is set; the first icon submitted becomes permanent there).
4. **Walk through the `run` and `report` skills** in a live session.

## Later, if the benchmark supports it

- **Hidden holdout evaluator.**
  A second evaluator command the agent never sees, run only on accepted candidates, with a limited number of consultations; the guard against overfitting the benchmark's inputs.
  The benchmark makes this the first candidate: every arm's encoding gains fell from 39x on the benchmark data to 15x on holdout data, and 3 of the 30 non-peiraloop agent runs shipped codecs that failed hidden inputs their tests passed.
- **Pareto objectives.**
  Several objectives with a non-dominated set instead of one objective plus constraints.
- **A Codex adapter** using `codex exec --json`, with peiraloop enforcing cost from token counts, because Codex has no spend cap.
- **Agent harness optimization.**
  Use peiraloop on Areteloop, Kleosloop and peiraloop itself, with cost per successful task as the objective.
  The harness under test must be a separate checkout, and the running harness's own spec and evaluator stay protected.
- **Exporters** to MLflow or other trackers, off by default.
- **Session-level error control** beyond the final confirmation, such as a Ladder-style threshold on a holdout, if the benchmark shows false accepts surviving confirmation.

## Not planned

- A cloud service, a shared marketplace of results, or team features.
- Parallel trials on one machine.
- An LLM judge as an objective.
