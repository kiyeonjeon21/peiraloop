---
name: init
description: "Set up a peiraloop experiment in this repository: turn the user's goal (\"make X faster while tests pass, budget 1 hour and $5\") into .peiraloop/spec.json with an objective, a trustworthy evaluator command, constraints, an editable scope, protected evaluator files and a budget, then validate it with a calibration run. Use when the user invokes /peiraloop:init, or asks in their own words to set up or define a peiraloop experiment. Never use it for a request that does not mention peiraloop."
argument-hint: "\"<what to improve, how it is measured, what must stay valid, budget>\""
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs *), Bash(peira *), Read, Glob, Grep, AskUserQuestion
---

Help the user define one experiment. The spec is the contract that decides what counts as better, so its quality matters more than speed.

- GOAL: $ARGUMENTS
- CLI: `node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs` (use this exact form for every command)
- Spec reference: ${CLAUDE_PLUGIN_ROOT}/references/spec.md

Current state:

!`node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs preflight`

Steps:

1. If GOAL is empty, ask the user what to improve and how they would measure it, then stop.
2. Read the spec reference. Inspect the repository for existing benchmarks, tests, build and dependency setup.
3. Choose the evaluator. Prefer an existing benchmark or test command. If none exists, propose a small benchmark script that prints `{"metrics": {...}}` as its last stdout line, show it to the user, and write it only after they agree. Benchmarks must not read anything the agent may change except the code under test.
4. Draft `.peiraloop/spec.json`:
   - `objective`: one metric, its direction, and a `minEffect` the user cares about. Never 0 for a noisy metric.
   - `evaluator.kind`: `deterministic` only if the same code always gives the same number (sizes, counts); otherwise `noisy`.
   - `evaluator.prepare`: whatever a fresh clone needs before the evaluator runs (installing dependencies, building). Runs happen in fresh checkouts outside the repository.
   - `guards`: the test commands that must keep passing. `constraints`: limits on other metrics.
   - `scope`: the narrowest paths the agent needs. `protected`: the benchmark, its data, the tests, and dependency manifests.
   - `budget`: what the user said. Ask if they did not say. The dollar figure caps agent spend as estimated by Claude Code at list price.
5. Run `check --calibrate --include-uncommitted`. Do not run the benchmark or the tests yourself: `check` runs both in a fresh checkout, the way a run will. It checks a snapshot of the working tree, so the spec and the evaluator files you just wrote are included without committing anything. Report the metric values, the noise and the smallest effect the run can detect. If the check fails, fix the spec or the evaluator and try again. If the smallest detectable effect is far above `minEffect`, say so plainly and suggest raising `minEffect`, more `sampling.looks`, or a less noisy benchmark.
6. Summarize the spec in a few lines (objective, evaluator, guards, scope, protected, budget).
7. If the check listed uncommitted files, tell the user to commit them before `/peiraloop:run`: a run measures committed code only, and the evaluator files are pinned from the commit it starts from. Never commit them yourself.

Do not start a run from this skill.
