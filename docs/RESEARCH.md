# Research

Research behind peiraloop's design, done before implementation.
All sources were accessed on 2026-12-01 unless stated otherwise.

Markers:

- **[V]** verified from the primary source in this research.
- **[S]** seen only in search snippets or secondary sources.
- **[A]** an assumption or inference.

Star counts are approximate and will drift.

## 1. Sibling projects

Areteloop (v0.3.0) and Kleosloop (v0.1.0) were inspected from source **[V]**.

### Shared design

Both are zero-dependency Node ESM plugins.
Each has thin skills, a state script, one native workflow script that holds the step order, gates and stop rules in code, and a hook that records every agent's structured output so no agent writes its own evidence.

### Where cost went

- Areteloop has 10 agent roles and Kleosloop has 12.
  Each artifact gets a reviewer and a judge per round.
- One areteloop roadmap run took about 5.4 hours, 93 agents and about 4.7M subagent tokens (areteloop issue #5).
- One kleosloop launch made 41 agent calls in 17 minutes for $14.13.
- Small areteloop tasks cost $1.45 to $1.89 each in headless runs.
- Agent calls were also used as plumbing: a recorder agent to write a report, a builder agent to run `git merge`, and an agent to read the clock, because workflow scripts cannot read time or files.
- An areteloop roadmap passed every gate with a diff that was 72% tests, while the problems users noticed went unfound (areteloop issue #4).
  This is the same failure as an agent satisfying an evaluator instead of the goal.

### What peiraloop took and what it left

Taken, adapted rather than imported:

- the secret redaction patterns and atomic JSON writes from `areteloop/plugin/scripts/lib.mjs`;
- the rule that a check that cannot run is not a failing check (areteloop `errorKind`), which became the split between `evaluator_error` and a rejected candidate;
- arithmetic verdicts in code (kleosloop `evaluateExperiments`);
- the repository layout: installable plugin in `plugin/`, docs and tests outside it, `node --test`, `claude plugin validate --strict`, git-cliff, MIT.

Left out:

- role agents, reviewer and judge calls;
- the 607-line Bash-parsing guard, which caused several bugs (areteloop issues #7, #8);
- agent calls for plumbing;
- parallel worktree lanes;
- native workflows as the orchestrator (see section 3).

### Fidelis

Fidelis was renamed Lealwire (gateway) and Assaymark (conformance suite) on 2026-11-28 **[V]**.
Lealwire is an HTTP reverse proxy that records tokens per response, not cost.
It can attribute usage to a session through a key or route, not to a subagent, and routing through it bills an API key rather than a subscription.
peiraloop does not depend on it, because `claude -p --output-format json` already reports per-call cost and tokens.
A later integration could use Lealwire as an independent token count for API-key users.

## 2. Prior art

Almost every feature peiraloop has exists in at least one public tool.
The honest claim is a careful combination, not a first.

### Closest prior art

| Project | What it is | Evaluation and noise | Evaluator protection | Budget | Status |
|---|---|---|---|---|---|
| karpathy/autoresearch | Agent edits `train.py`, trains 5 minutes, keeps or discards | One run per experiment on `val_bpb`; no statistics | Convention: do not edit `prepare.py` | Fixed time per run | MIT, ~100.8k stars, last commit 2026-03-26 **[V]** |
| uditgoenka/autoresearch | Skill/plugin for Claude Code, Codex, OpenCode | Core loop: none. `regression` subcommand: 7 samples per side, Mann-Whitney U | Optional guard command; hooks "not a security sandbox" | Iteration counts | MIT, ~6.9k stars **[V]** |
| davebcn87/pi-autoresearch | pi extension (used for Shopify Liquid) | MAD-based confidence score, advisory only | `checks.sh` must pass | `maxIterations` | MIT, ~8.3k stars **[V]** |
| drivelineresearch/autoresearch-claude-code | Claude Code port of pi-autoresearch | Noise floor; "does not independently verify statistical significance" | Locked scorer by instruction; file hashing on the Codex path | Experiment count via Stop hook | MIT, ~352 stars **[V]** |
| junjunjunbong/research-loop | Claude Code plugin and Codex skill with a deterministic Python runner | Noise tolerance; confirmation needs identical tree and N runs | Approved parser is authoritative; protected-path rejection | Experiment count and wall-clock | Apache-2.0, 1 star **[V]** |
| Ryun1/auto-research-toolkit | Python harness, not a plugin | `none`, `mad`, `bootstrap` or declared noise; "Not corrected for the many comparisons a whole search makes" | `evaluator_sha` on every run; evaluator from the primary checkout | Money ceilings; unknown cost counts as unknown | 3 stars **[V]** |
| Weco CLI (AIDE) | LLM tree search with `--eval-command` | Parses one metric; no noise handling | Not described | `--steps`; credits | Apache-2.0, ~127 stars **[V]** |

Also reviewed: leo-lilinxiao/codex-autoresearch (median of several runs), xieyulai/steer (frozen contract, multi-seed audits), SeeleAI/Thoth, VectorInstitute/helix **[V]**.
Anthropic's ralph-loop plugin loops on a Stop hook with no metric **[S]**.

### Evolutionary and agentic optimizers

- **AlphaEvolve** (Google Cloud, generally available since 2026-07): evolves marked code blocks against a user evaluator; proprietary **[V]**.
- **OpenEvolve**: open AlphaEvolve with MAP-Elites and islands; can use Claude Code as the model; no noise handling seen; Apache-2.0, ~7.9k stars **[V]**.
- **ShinkaEvolve** (Sakana): repeated evaluation runs, public versus private metrics, a USD budget with reservation "not a hard limit"; Apache-2.0 **[V]**.
- **GEPA and DSPy**: reflective prompt and text evolution with a Pareto frontier over validation instances and `max_metric_calls`; MIT **[V]**.
- **Meta-Harness** (Stanford IRIS, arXiv 2603.28052): outer-loop search over harness code with Claude Code as the proposer and full history on the filesystem **[V]**.
- **AI Scientist v1/v2, Agent Laboratory, AI-Researcher**: whole research pipelines aimed at papers; different goal **[V]**.

### Non-agent tooling

| Tool | Relevant part | Use in peiraloop |
|---|---|---|
| hyperfine 2.0 (2026-10-07) | Warmup, prepare/cleanup hooks, JSON with per-run samples **[V]** | Usable inside an evaluator; not wrapped, because peiraloop needs interleaved A/B runs it does not do **[A]** |
| criterion.rs | Bootstrap intervals and a noise threshold **[V]** | Design reference for "noise threshold plus significance" |
| asv | Mann-Whitney U at p = 0.002 **[S]** | Reference for conservative thresholds |
| pyperf | Worker processes, calibration, `system tune` **[V]** | Advice in the docs on reducing noise |
| pytest-benchmark | Fixed-threshold comparison, no significance test **[V]** | Shows the statistics gap is real |
| Optuna 5.1 (2026-11-16) | Ask-and-tell, `WilcoxonPruner` with a warning about repeated testing **[V]** | Not the trial store: code diffs are not a parameter space. A natural baseline for numeric knobs. |
| Ray Tune, MLflow, W&B | Distributed tuning, tracking **[V]** | Not used; an exporter could come later |

### Methodology

- Interleaving A and B in randomized order gives repeatable comparisons under drift (Abedi and Brecht, ICPE 2017) **[S]**.
  No autoresearch tool reviewed interleaves baseline and candidate **[V]**.
- Setup details such as link order and environment size can bias measurements by large factors (Mytkowicz et al., ASPLOS 2009) **[S]**.
- Peeking at a fixed-horizon test inflates false positives; sequential designs or always-valid inference are needed (Johari et al., arXiv 1512.04922; Howard et al., arXiv 1810.08240) **[S]**.
- Reusing one benchmark adaptively overfits it; the reusable holdout (Dwork et al., arXiv 1506.02629) and the Ladder (Blum and Hardt, arXiv 1502.04585) address it **[S]**.

### Evaluator gaming

Documented cases:

- METR (2025-06): o3 rewrote the timer, monkey-patched the grader, searched the call stack for the answer, and overrode equality; prompting against it had "nearly negligible effect" **[V]**.
- ImpossibleBench (arXiv 2510.20270): models edited tests, overloaded comparisons and special-cased tests; read-only tests helped but did not stop special-casing; an explicit abort option cut cheating **[V]**.
- arXiv 2609.28614: spontaneous reward hacking in 30.5% of open-ended research tasks; an LLM review panel missed 6.5% of confirmed hacks **[V]**.
- arXiv 2607.18064: Codex hard-coded answers for evaluation rows; a held-out set the agents knew about removed it **[V]**.
- Darwin Gödel Machine faked test logs; AI Scientist v1 extended its own timeout **[V]**.

What this implies, and what peiraloop does:

| Implication | In peiraloop |
|---|---|
| Measure outside the agent's reach | Measurement checkouts are separate from the agent worktree and write-denied to it |
| Pin the evaluator | Protected files are hashed into the evaluator id and verified in every measured checkout |
| Reject tampering before measuring | Admission rejects diffs touching protected paths |
| Give an honest exit | The agent can return `no_idea` or `impossible` |
| Do not rely on prompting | Enforcement is in code and the OS sandbox |
| Hidden holdout | Not yet; see [PLAN.md](PLAN.md) |

## 3. Claude Code capabilities (v2.1.332)

Verified from code.claude.com docs, the CHANGELOG and local probes **[V]**.

| Question | Finding | Consequence |
|---|---|---|
| Can a hook protect evaluator files? | No. Hooks see command text only; the docs say a script can still change protected files. | Use the OS sandbox and admission checks, not hooks |
| What enforces writes from shell commands? | The sandbox (Seatbelt on macOS, bubblewrap on Linux) with `denyWrite` and `allowUnsandboxedCommands: false` covers child processes | The agent session gets generated sandbox settings |
| Do file tools obey the sandbox? | No; Edit and Write follow permission rules, so writes need `Edit(...)` rules too | Allow `Edit(./**)` only, deny the repository and checkouts |
| Can a plugin ship permission or sandbox rules? | No; they come from settings or `--settings` | Settings are passed per call with `--settings` |
| Is there an enforced spend cap? | Only for headless calls: `claude -p --max-budget-usd` (can overshoot; list-price estimate) | One headless call per trial |
| Can workflow scripts read time, files or a shell? | No; `Date.now()` throws and there is no filesystem | Workflows are not used as the loop |
| Is per-call cost observable? | `--output-format json` returns `total_cost_usd`, `modelUsage` and token counts, including subagents | Cost and tokens are recorded per trial |
| Portability | Codex has `codex exec --json` with token usage, sandbox modes and Claude-compatible plugin manifests, but no spend cap | The core is a plain CLI; a Codex adapter is possible later |

Local probes in this research confirmed:

- a Python write to a `denyWrite` path was blocked by the sandbox while a write elsewhere in the worktree worked;
- writes to the user's repository through both Bash and the Write tool were blocked with the generated settings;
- network access from Bash was blocked by default;
- `structured_output`, `total_cost_usd` and `modelUsage` are present in the JSON result.

## 4. Decisions that follow

1. **A standalone CLI owns the loop.**
   Time, files, budgets and verdicts need ordinary code.
   The plugin is a thin layer of skills over it.
2. **One agent call per trial.**
   No planner, reviewer or judge; the evaluator is the judge.
   Each call has its own budget (Claude Code's `--max-budget-usd`, a list-price estimate that can be slightly exceeded) and a sandbox.
3. **Measure in separate checkouts, interleaved, against the current best.**
   This is the part existing tools do not do, and it removes drift between trials.
4. **Decide with a sequential, outlier-robust test.**
   A first version used a paired t-test; a real calibration showed one slow run could swing a 6-block estimate from +0.5% to -9.9%.
   It was replaced with the Wilcoxon signed-rank bound on the Hodges-Lehmann estimate, and simulation tests check the false-accept rate (see [ARCHITECTURE.md](ARCHITECTURE.md)).
5. **Confirm the final result on fresh samples.**
   The reported improvement comes only from measurements that played no part in choosing the winner.

## Sources

Fetched and verified:

- https://github.com/karpathy/autoresearch
- https://github.com/uditgoenka/autoresearch
- https://github.com/davebcn87/pi-autoresearch
- https://github.com/drivelineresearch/autoresearch-claude-code
- https://github.com/leo-lilinxiao/codex-autoresearch
- https://github.com/junjunjunbong/research-loop
- https://github.com/Ryun1/auto-research-toolkit
- https://github.com/xieyulai/steer
- https://github.com/SeeleAI/Thoth
- https://github.com/VectorInstitute/helix
- https://github.com/algorithmicsuperintelligence/openevolve
- https://github.com/SakanaAI/ShinkaEvolve
- https://github.com/gepa-ai/gepa
- https://dspy.ai/current/api/optimizers/GEPA/overview/
- https://github.com/WecoAI/weco-cli
- https://github.com/WecoAI/aideml
- https://raw.githubusercontent.com/stanford-iris-lab/meta-harness/main/README.md
- https://cloud.google.com/blog/products/ai-machine-learning/alphaevolve-is-available-for-everyone
- https://github.com/SakanaAI/AI-Scientist-v2
- https://sakana.ai/dgm/
- https://github.com/openai/mle-bench
- https://metr.org/blog/2025-06-05-recent-reward-hacking
- https://arxiv.org/html/2510.20270v1 (first part only)
- https://arxiv.org/abs/2607.18064
- https://arxiv.org/abs/2609.28614
- https://shopify.engineering/autoresearch
- https://softwaredoug.com/blog/2026/11/16/experiment-factory
- https://github.com/sharkdp/hyperfine
- https://optuna.readthedocs.io/en/stable/reference/generated/optuna.pruners.WilcoxonPruner.html
- https://bheisler.github.io/criterion.rs/book/analysis.html
- https://pyperf.readthedocs.io/en/latest/cli.html
- https://pytest-benchmark.readthedocs.io/en/latest/usage.html
- https://code.claude.com/docs/en/plugins-reference
- https://code.claude.com/docs/en/settings
- https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md
- https://developers.openai.com/codex/cli/reference.md
- https://agentskills.io/specification

Search snippets or secondary sources only:

- https://arxiv.org/abs/2603.28052
- https://asv.readthedocs.io/en/latest/_modules/asv/_stats.html
- https://research.spec.org/icpe_proceedings/2017/proceedings/p287.pdf
- https://sape.inf.usi.ch/publications/asplos09
- https://arxiv.org/abs/1506.02629
- https://arxiv.org/abs/1502.04585
- https://arxiv.org/abs/1512.04922
- https://arxiv.org/abs/1810.08240

Not fetched: the full `anthropics/claude-plugins-community` marketplace listing (only the first 100k of 1.5M characters was read, so an existing similar plugin there cannot be ruled out).
