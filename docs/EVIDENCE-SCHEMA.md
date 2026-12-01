# Evidence schema

Everything a run knows is in `.peiraloop/runs/<runId>/` and in git refs under `refs/peiraloop/<runId>/`.
The code that writes it is `plugin/core/ledger.mjs` and `plugin/core/loop.mjs`; this page describes the format.
Records carry `schemaVersion: 1`.
A future version adds fields freely and bumps the version only for changes that alter meaning.

## Files

| File | Written | Contents |
|---|---|---|
| `run.json` | atomically, after every state change | the run: spec snapshot, evaluator identity, baseline, best, spend, sessions, calibration summary, confirmation summary |
| `trials.jsonl` | appended once per finished trial | one trial record per line |
| `current.json` | while a trial is in flight | `{trialId, phase, startedAt, agent?, record?}`; removed when the trial is recorded |
| `calibration.json` | once | every raw A/A block of the baseline against itself |
| `confirmation.json` | once, at the end | every raw block of the final best against the baseline |
| `reproductions.jsonl` | appended per `peira reproduce` | re-measurements and whether the recorded verdict held |
| `agent-settings.json` | per trial | the sandbox and permission settings passed to the agent |
| `logs/<trial>-agent.json` | per trial | the prompt and the adapter result (redacted) |
| `report.md` | at the end, and on `peira report` | the human report, generated from the files above |

Run ids look like `20261201-011642-31a4`: local start time plus four random hex digits.

## Git refs

| Ref | Points at |
|---|---|
| `refs/peiraloop/<run>/baseline` | the commit the run started from |
| `refs/peiraloop/<run>/tN` | the candidate of trial N, whatever its outcome (absent if the trial produced no change) |
| `refs/peiraloop/<run>/best` | the current best accepted candidate |

Candidate commits are authored by `peiraloop <peiraloop@localhost>` with the hypothesis as the message.
They are ordinary commits: `git show`, `git diff refs/peiraloop/<run>/baseline refs/peiraloop/<run>/best`, `git checkout --detach refs/peiraloop/<run>/t3` all work.
`git for-each-ref refs/peiraloop/<run>/ --format='%(refname)' | xargs -n1 git update-ref -d` removes a run's refs.

## run.json

```jsonc
{
  "schemaVersion": 1,
  "runId": "20261201-011642-31a4",
  "status": "running | interrupted | finished | failed",
  "stopReason": "max_trials | no_progress | time_budget | cost_budget | agent_gave_up | evaluator_error | calibration_failed | signal SIGINT | null",
  "error": null,
  "pluginVersion": "0.1.0",
  "spec": { /* the full spec with defaults, as used by this run */ },
  "evaluatorId": "22391dca7d51e036",
  "previousEvaluatorId": null,
  "baselineCommit": "a31008b0...", "baselineTree": "...",
  "protectedFiles": [{ "path": "bench/bench.js", "blob": "..." }],
  "environments": [{ "id": "...", "platform": "darwin", "release": "...", "arch": "arm64", "cpu": "...", "cpus": 10, "memGb": 32, "node": "v24.21.0", "git": "2.50.1", "lockfiles": { "package-lock.json": "..." } }],
  "sessions": [{ "start": "...", "end": "..." }],
  "spend": { "costUsd": 0.18, "unknownCostCalls": 0, "agentCalls": 3, "tokens": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 } },
  "slots": { "incumbent": "a" },
  "calibration": { "blocks": 12, "baselineValue": 80.38, "medianRunMs": 131.8, "prepareMs": 0, "guardsMs": 0, "aa": {}, "detectableEffect": 0.064, "warnings": [] },
  "baselineValue": 80.38,
  "best": { "trialId": "t3", "commit": "...", "tree": "...", "value": 7.22 },
  "confirmation": { "status": "confirmed | not_confirmed | skipped | error", "effect": 10.11, "effectCi": [9.95, 10.28], "improvedAtAll": true, "baseline": 79.6, "best": 7.22 }
}
```

A new session appends to `sessions` and, if the machine or toolchain changed, to `environments`.

## Trial record

One line of `trials.jsonl`:

```jsonc
{
  "schemaVersion": 1,
  "runId": "...", "trialId": "t2",
  "parent": "t1", "parentCommit": "...",
  "evaluatorId": "...", "environment": "<fingerprint id>",
  "startedAt": "...", "endedAt": "...", "durationMs": 14873,

  "hypothesis": "one sentence from the agent",
  "rationale": "the evidence behind it",
  "notes": "anything for later trials, or null",
  "selfMeasured": null,  // only for self_rejected: { "incumbent": 44, "candidate": 52, "verified": false }

  "agent": {
    "adapter": "claude", "ok": true, "error": null, "durationMs": 13903,
    "costUsd": 0.052, "costKnown": true, "costKind": "estimated | reported | none | assumed_cap",
    "budgetUsd": 0.5,
    "tokens": { "input": 9, "output": 1203, "cacheRead": 40210, "cacheWrite": 5000 },
    "turns": 5, "models": ["claude-sonnet-5-5"], "subtype": "success",
    "log": "logs/t2-agent.json"
  },

  "commit": "...", "tree": "...",
  "changedFiles": [{ "status": "M", "path": "src/wordfreq.js" }],
  "diffStat": "1 file changed, 22 insertions(+), 10 deletions(-)",

  "outcome": "accepted",
  "verdict": {
    "outcome": "accepted",
    "reason": null,
    "guards": [{ "name": "tests", "command": "...", "ok": true, "exit": 0, "wallMs": 210.4 }],
    "looks": [{ "n": 6, "decision": "accept", "estimate": 0.99, "lower": 0.95, "upper": 1.03 }],
    "summary": { "n": 6, "estimate": 0.999, "ci": [0.948, 1.056], "effect": 1.717, "effectCi": [1.581, 1.869], "incumbent": 24.8, "candidate": 9.13 },
    "constraints": [{ "metric": "correct", "op": "==", "value": 1, "observed": 1, "ok": true }],
    "log": null
  },

  "measurement": {
    "slots": { "incumbent": "b", "candidate": "a" },
    "warmup": [{ "side": "a", "ok": true, "wallMs": 131.2 }],
    "blocks": [
      { "i": 0, "order": ["b", "a"],
        "a": { "ok": true, "metrics": { "ms": 24.9, "correct": 1, "wall_ms": 120.5 }, "wallMs": 120.5 },
        "b": { "ok": true, "metrics": { "ms": 9.1, "correct": 1, "wall_ms": 104.2 }, "wallMs": 104.2 },
        "diff": 1.0063 }
    ]
  }
}
```

In `measurement.blocks`, `a` is always the incumbent and `b` the candidate; `order` is the order they ran in.
`diff` is on the decision scale: `ln(incumbent / candidate)` for a relative `minEffect` on a minimized metric, `ln(candidate / incumbent)` when maximizing, and the plain difference (oriented so positive is better) for an absolute one.
`estimate`, `lower`, `upper` and `ci` are on that scale.
`effect` and `effectCi` are on the user's scale: `exp(x) - 1` for relative, unchanged for absolute.
A deterministic trial has one block with an extra `bRepeat` run and no `looks`.

### Outcomes

| Outcome | Measured | Meaning |
|---|---|---|
| `accepted` | yes | the lower bound of the improvement is above `minEffect` and every constraint holds; becomes the new best |
| `rejected` | yes or partly | below `minEffect`, worse, a guard or `prepare` failed, a constraint was violated, or the candidate's evaluator run failed |
| `inconclusive` | yes | neither accepted nor rejected at the last look |
| `invalid` | no | empty, touched a protected path, changed paths outside scope, or a measured checkout's evaluator files did not match |
| `duplicate` | no | the same tree as an earlier candidate or the baseline |
| `self_rejected` | no | the agent implemented an idea, measured it itself, and abandoned it; its numbers are in `selfMeasured` and are not verified. The tried diff is kept as `refs/peiraloop/<run>/tN` |
| `no_change` | no | the agent had no worthwhile idea |
| `gave_up` | no | the agent judged the objective impossible within the rules; the run stops |
| `agent_error` | no | the agent call failed, timed out or ran out of budget before answering |
| `evaluator_error` | partly | the incumbent's measurement failed, or a deterministic evaluator was not deterministic; the run stops |
| `budget_cut` | partly | time ran out during measurement; the run stops |
| `interrupted` | unknown | the process stopped during the trial; recorded on resume |

### Measured, estimated and assumed

- Times (`wallMs`, `durationMs`, session times) are measured by peiraloop.
- Token counts come from the agent runtime's usage report and are measured.
- `costUsd` with `costKind: "estimated"` is Claude Code's list-price estimate, not a bill.
- `costKind: "assumed_cap"` means the cost is unknown (the call was killed or crashed) and the trial's cap was charged against the budget.
- `costKind: "none"` is the command adapter, which has no model cost unless the proposer reports one (`"reported"`).

## Reproduction record

One line of `reproductions.jsonl`:

```jsonc
{
  "at": "...", "target": "best | tN", "label": "t3 vs baseline",
  "commit": "...", "against": "...", "evaluatorId": "...",
  "environment": "<fingerprint id>", "environmentChanges": ["node: v24.21.0 -> v24.22.0"],
  "guardsOk": true, "decision": "accept", "summary": { /* as in a trial */ },
  "original": { /* the recorded verdict or confirmation */ },
  "holds": true
}
```

`holds` is true when an accepted result is accepted again, or a non-accepted one is again not accepted.

## Privacy

Everything is local.
Trial records and logs pass through secret redaction before they are written.
`run.json` keeps the spec exactly as written, because a resumed run needs it; keep secrets out of `evaluator.env` and pass them through the environment instead.
Run evidence is excluded from git through `.git/info/exclude`; nothing is uploaded or shared unless the user does it.
