# Security

peiraloop runs an AI agent that edits code, then runs that code.
This page states what is enforced, by what, and what is not.

## Threat model

The main adversary is the agent itself, acting in good faith or not:

- **Evaluator gaming.**
  Documented agents have edited tests, patched timers, overridden equality, special-cased benchmark inputs and faked logs (see [RESEARCH.md](RESEARCH.md#evaluator-gaming)).
  Prompting against it does not work reliably.
- **Escaping the sandbox of the experiment.**
  Writing to the user's repository, to the measurement checkouts, or to peiraloop's evidence.
- **Prompt injection.**
  The agent reads the repository, which may contain text written to steer it.
- **Exfiltration and side effects.**
  Network access, publishing, or anything beyond editing files in scope.

Out of scope: a malicious evaluator, guard or `prepare` command written by the user, and a malicious proposer for the command adapter.
Those run with the user's own permissions.

## What is enforced, and by what

| Protection | Enforced by | Strength |
|---|---|---|
| Candidates cannot change protected paths, `.peiraloop/`, `.claude/`, `CLAUDE.md`, `AGENTS.md`, `.mcp.json`, `.gitmodules` | Admission in code, on the committed diff, before any measurement | Hard: such a candidate is `invalid` and never measured |
| Candidates cannot change paths outside scope | Admission in code | Hard |
| Evaluator files in every measured checkout are the pinned ones | Blob-by-blob verification in code against the files at the run's start commit | Hard |
| Measurement happens where the agent cannot write | Separate checkouts, write-denied in the agent's sandbox settings | Hard for shell commands and their children (OS sandbox); hard for the file tools (permission rules) |
| The agent cannot write to the user's repository or the evidence | Sandbox `denyWrite` plus `Edit(...)` deny rules on the repository root | Same as above |
| The agent's shell commands have no network | Sandbox network allowlist, empty by default | OS-level for shell commands |
| No web tools, MCP servers, skills or subagents in the agent session | `--tools Bash,Read,Edit,Write,Glob,Grep`, `--strict-mcp-config`, `--disable-slash-commands` | Enforced by Claude Code |
| No unsandboxed retry | `allowUnsandboxedCommands: false`, `failIfUnavailable: true` | Enforced by Claude Code; the call fails rather than running unsandboxed |
| Agent spend per call | `--max-budget-usd` | Enforced by Claude Code from its list-price estimate; can overshoot slightly |
| Evaluator criteria cannot change silently | The evaluator id covers the spec's evaluation fields and protected file contents; a new run with a different id needs `--new-evaluator` | Hard in the CLI; the skill asks the user before passing the flag |
| Uncommitted user work is never touched | The user's working tree is only read; runs measure commits | Hard |
| Nothing is published or pushed | No command pushes, merges or deploys; `apply` only creates a local branch | Hard |
| Secrets in records and logs | Redaction patterns on every trial record and log | Best effort: pattern-based |

The sandbox settings are generated per call and stored as `agent-settings.json` in the run directory, so they can be inspected.
Integration tests check the generated settings and the flags passed to Claude Code.
`npm run test:live` checks the real sandbox: it runs the Claude adapter with the generated settings and verifies on disk that Python, Node and shell writes to the repository, a measurement checkout and protected files are blocked, that file-tool writes outside the worktree are denied, that the network is unreachable, and that the worktree itself stays writable.
It needs a logged-in Claude Code and costs about half a cent, so it is not part of `npm test`.
It passed on macOS with Claude Code 2.1.332 on 2026-12-01; it has not been run on Linux.

## What is not enforced

- **In-process manipulation of the metric.**
  An evaluator that imports the code under test can be fooled by it: the code can patch `performance.now`, print a fake metrics line at exit, or detect the inputs.
  peiraloop cannot see inside the evaluator process.
  Mitigations: `wall_ms` is timed from outside the process; guards can check correctness on inputs the benchmark does not use; the evaluator can run the code under test in a child process.
- **Special-casing benchmark inputs.**
  A change that is genuinely faster on the benchmark's data but useless elsewhere is a real improvement by the evaluator's definition.
  Guards that test other inputs are the defence; a hidden holdout evaluator is planned.
- **Reading.**
  The agent can read files outside its worktree, including the user's home directory, with the permissions Claude Code gives it.
  The sandbox restricts writes and network, not reads.
- **The sandbox depends on the platform.**
  It is Seatbelt on macOS and bubblewrap on Linux and WSL2.
  It is not available on native Windows, where the Claude adapter refuses to run.
  If the session that starts `peira` is itself sandboxed, the nested sandbox may fail; every trial then ends as `agent_error`, and nothing runs unsandboxed.
- **User hooks and plugins still load in the agent session.**
  peiraloop does not pass `--bare`, so that subscription logins keep working.
  Hooks run outside the sandbox; they are the user's own configuration.
- **The command adapter is not sandboxed.**
  It is meant for tests, baselines and other trusted proposers.
- **Prompt injection is contained, not prevented.**
  Text in the repository can still steer the agent's edits.
  What it cannot do is change the evaluator, reach the network, write outside the worktree, or get an unmeasured change accepted.

## Recommendations

- Protect the benchmark, its data, the tests and the dependency manifests.
- Keep `scope` as narrow as the task allows.
- Add guards that check correctness on inputs the benchmark does not use.
- Leave `agent.allowedDomains` empty unless a trial truly needs a host.
- Review the best diff before applying it.
  `peira apply` only creates a branch; merging is yours.

## Reporting a vulnerability

Open a private security advisory on the GitHub repository, or contact the maintainer listed in `plugin/.claude-plugin/plugin.json`.
