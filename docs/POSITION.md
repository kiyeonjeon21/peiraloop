# Position

## The question

Given an objective, a trustworthy evaluator and a finite budget, how much verified improvement can an AI agent achieve?

peiraloop exists to make that question measurable.
"Verified" carries the weight: a single better number is not an improvement, and neither is an agent saying it made one.

## What is already solved elsewhere

Most of what an "autoresearch" loop does is available today, and peiraloop does not claim otherwise ([RESEARCH.md](RESEARCH.md#2-prior-art)):

- Keep-or-revert loops on a metric: karpathy/autoresearch and its many derivatives, including Claude Code plugins with thousands of users.
- Guard commands, ledgers, iteration budgets and git-based rollback: most of them.
- A deterministic runner, protected paths, an inconclusive state and worktrees: junjunjunbong/research-loop.
- Evaluator hashing, holdouts, bootstrap noise handling and money ceilings: Ryun1/auto-research-toolkit.
- Population-based search over code: OpenEvolve, ShinkaEvolve, AlphaEvolve.
- Prompt and text optimization: DSPy and GEPA.
- Numeric parameter search: Optuna.

## What peiraloop does differently

The differences are about the integrity of each verdict and what each verdict costs:

1. **The incumbent is re-measured next to every candidate, interleaved in random order.**
   No tool reviewed does this.
   It removes drift between trials and between sessions.
2. **Sequential, outlier-robust acceptance with a known false-accept rate.**
   A trial stops as soon as the result is clear in either direction, and otherwise ends as inconclusive.
   Each verdict is rejected or accepted at a stated alpha, which simulation tests check.
3. **Calibration before any spend.**
   The run measures its own noise first, and refuses when `minEffect` is below what the run can detect, so the money is not spent on inconclusive trials.
4. **The reported improvement comes only from a confirmation on fresh samples.**
   Selecting the best of many noisy trials inflates the winner; the confirmation removes that bias from the headline number.
5. **Evaluator protection outside the agent.**
   Admission checks, pinned evaluator files verified in every measured checkout, measurement checkouts the agent cannot write, and an OS sandbox on every agent call.
   Existing Claude Code plugins in this space say they are not a sandbox.
6. **One agent call per trial, with a spend cap per call.**
   The cap is Claude Code's list-price estimate, and the call in progress can exceed it slightly.
   No planner, reviewer or judge: the evaluator is the judge.
   Cost is recorded per trial, labelled measured or estimated, and reported as verified improvement per dollar.

In the [comparative benchmark](BENCHMARKS.md#2-comparative-benchmark-2026-12-01), the evidence supports points 2, 4 and 6: no false improvements in 15 runs, against 4 for a simple loop, and early stops where there was nothing to find.
It does not show bigger improvements than a simple loop, and a single agent session was much cheaper on easy tasks.
So the value is in trusting the results, not in their size.

None of these is novel as an idea.
They are standard practice in benchmarking and experimentation, rarely applied to agent loops.

## Who it is for

- Engineers who have a benchmark and want an agent to work on it unattended, but will only take results they can check.
- People building agent harnesses who want to compare prompts, tools or workflows by cost per verified improvement.
- Anyone who has watched an agent declare victory on a number that does not reproduce.

It is not for:

- Problems without a measurable evaluator; build the evaluator first.
- Numeric hyperparameter sweeps; Optuna does that better and cheaper.
- Population search over small code regions with a fast evaluator; OpenEvolve and ShinkaEvolve do that.
- Paper-writing research agents.

## Relation to Areteloop and Kleosloop

The three are independent plugins by the same author.

- Areteloop builds software until an independent quality gate passes.
- Kleosloop runs go-to-market work with evidence-backed claims.
- peiraloop runs measured experiments.

They share conventions (layout, zero runtime dependencies, evidence written by code, not by agents), not code.
A shared framework would be premature.
Two interoperability points are natural later:

- peiraloop can optimize the other two harnesses, with their evaluation suites as protected evaluators and their cost per completed task as the objective.
- The trial record format is documented and versioned, so other tools can read it.

## Honest limits

- One objective plus constraints; no Pareto search yet.
- Sequential trials only.
- An evaluator that imports the code under test can be fooled from inside the process ([SECURITY.md](SECURITY.md)).
- No hidden holdout yet, so overfitting the benchmark's inputs is guarded only by the user's guards.
- Dollar figures are Claude Code's list-price estimates.
- Claude Code is the only agent runtime so far.
