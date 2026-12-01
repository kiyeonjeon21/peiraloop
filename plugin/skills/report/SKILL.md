---
name: report
description: "Explain the results of a peiraloop run from its evidence: the confirmed improvement against the baseline, every trial with its outcome and interval, cost and time; and help reproduce a result or create a branch at the best commit. Use when the user invokes /peiraloop:report or asks about the results of a peiraloop run. Never use it for a request that does not mention peiraloop."
argument-hint: "[--run <id>]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs *), Bash(peira *), Read
---

!`node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs report $ARGUMENTS 2>&1 || true`

Explain this report to the user.

- Lead with the confirmation: the best result re-measured against the baseline on fresh samples, with its interval. That is the only number to call a verified improvement.
- Point out what was learned from rejected and inconclusive trials when it is useful, using the hypotheses in the table.
- Do not round up, extrapolate, or describe an unconfirmed trial as an improvement.
- `self_rejected` trials are ideas the agent tried and dropped after measuring them itself. Its numbers were not verified by peiraloop; say so if you quote them.
- If the user wants more detail on a trial, read `.peiraloop/runs/<run>/trials.jsonl` (raw samples are in `measurement.blocks`) and `logs/`.
- To check a result again: `node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs reproduce <trial|best> --run <id>`.
- To take the result: `node ${CLAUDE_PLUGIN_ROOT}/core/cli.mjs apply --run <id>` creates a branch at the best commit and changes nothing else. Run it only when the user asks.
