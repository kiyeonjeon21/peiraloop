---
name: run
description: "Start or resume a peiraloop experiment run: an agent proposes one change per trial in an isolated, sandboxed worktree, the protected evaluator measures it against the current best, and code accepts, rejects or marks it inconclusive until a budget or stop rule ends the run. Use when the user invokes /peiraloop:run, or asks in their own words to run or resume a peiraloop experiment. Never use it for a request that does not mention peiraloop. Arguments: --resume to continue an interrupted run; --new-evaluator only after the user confirmed the evaluator change; --allow-underpowered only after the user accepted a noisy evaluator."
argument-hint: "[--resume] [--new-evaluator] [--allow-underpowered]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs *), Bash(peira *), AskUserQuestion
---

Run the experiment defined in `.peiraloop/spec.json`.

- ARGUMENTS: $ARGUMENTS
- CLI: `node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs`

Current state:

!`node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs preflight`

Steps:

1. If there is no valid spec, tell the user to run `/peiraloop:init` and stop. If a run is already running, show its status and stop.
2. Before a new run, tell the user in one or two lines what it will spend at most (trials, minutes, dollars from the budget) and that the dollar cap is Claude Code's list-price estimate. Do not ask for confirmation unless the budget is missing or the user seems unaware of it.
3. Start it with the Bash tool in the background (`run_in_background: true`), because a run takes up to the time budget:
   `node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs run <ARGUMENTS>`
   Pass `--new-evaluator` or `--allow-underpowered` only when ARGUMENTS contains them. If the run refuses because the evaluator changed or is too noisy, explain why and ask the user before retrying with the flag.
4. The agent in each trial runs in Claude Code's OS sandbox. If this session itself runs Bash in a sandbox, the nested sandbox may fail and every trial ends as `agent_error`. In that case, ask the user to start the run from a terminal with `peira run` (see the README), and stop.
5. While it runs, do not poll. If the user asks for progress, run `status`.
6. When it finishes, run `report` and summarize it for the user:
   - Lead with the confirmation line: the improvement re-measured against the baseline on fresh samples, with its interval. If it was not confirmed, say the accepted trials are unverified.
   - Then outcomes, time and estimated cost.
   - Never describe an improvement larger than the confirmation shows. Never call an inconclusive or rejected trial an improvement.
7. Offer `apply` (a branch at the best commit, nothing merged) only if the confirmation passed. Do not run it unless the user asks.
