---
name: status
description: "Show the progress of the current or latest peiraloop run: trials so far and their outcomes, the best verified value, time and estimated cost against the budget, and the trial in flight. Use when the user invokes /peiraloop:status or asks how a peiraloop run is going. Never use it for a request that does not mention peiraloop."
argument-hint: "[--run <id>]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs *), Bash(peira *)
---

!`node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs status $ARGUMENTS 2>&1 || true`

Summarize this for the user in a few lines. If the run is not running but not finished, tell them `/peiraloop:run --resume` continues it.
