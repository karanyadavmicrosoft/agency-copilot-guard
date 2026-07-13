# Agency Orchestrator

A user-controlled model router for Agency Copilot. Every architect, explorer, implementer, advisor, and reviewer is an `agency copilot` session; roles differ only by the Copilot model, tool permissions, timeout, and AI-credit cap selected by the user. Candidate patches are independently reviewed, deterministically verified, and never applied without explicit user approval.

## Install

```powershell
npm install
npm run build
node dist/src/index.js install
node dist/src/index.js doctor
```

The installer writes only these user resources and preserves other MCP entries:

- `~/.copilot/agents/cost-orchestrator.md`
- `~/.copilot/mcp-config.json` entry `agency-orchestrator`
- `~/.agency/orchestrator.yaml` when it does not already exist

## Start

The launcher reads the architect model and Copilot credit cap from the layered configuration:

```powershell
node C:\Users\karanyadav\agency-orchestrator\dist\src\index.js launch --cwd C:\path\to\repo
```

Or start Agency directly after installation:

```powershell
agency copilot --agent cost-orchestrator --model claude-opus-4.5 --max-ai-credits 30
```

Configuration precedence is explicit path, repository `.agency/orchestrator.yaml`, user `~/.agency/orchestrator.yaml`, then built-in defaults. Every role controls its Copilot model, permission profile, timeout, and AI-credit cap. `orchestrator.example.yaml` contains all fields.

Model values are open Agency Copilot slugs. You can configure a newer thinking model such as `gpt-5.6` or `claude-opus-4.8` without changing this project; Agency Copilot validates account availability when the session starts. The orchestrator never claims an untested slug is available and never silently substitutes it.

## Presets

```powershell
node dist/src/index.js preset economy
node dist/src/index.js preset balanced
node dist/src/index.js preset assurance
node dist/src/index.js preset critical
node dist/src/index.js preset manual
```

- `economy`: minimum lanes; review only for elevated evidence.
- `balanced`: one worker for small verified changes, conditional review, bounded repair.
- `assurance`: exploration and review are mandatory.
- `critical`: premium advice, competing isolated implementations, and review.
- `manual`: preserves explicit user approval while applying risk-driven lane selection.

The deterministic classifier uses declared paths, interfaces, objective terms, file count, and verification availability. A user may override the resulting `tiny`, `routine`, `high`, or `critical` risk, and the override is recorded.

Repository operations such as `git status`, `git push`, builds, and tests use zero model calls: the user supplies exact `operations` commands, and the orchestrator executes only configured prefixes while blocking destructive arguments such as force push. One-file documentation, formatting, and rename work uses `mechanical`. Premium architect/advisor models are reserved for design and risk decisions. Failed verification can invoke the `repair` role up to `adaptive.maxRepairAttempts`; review is triggered by policy, missing/failing verification, or configured changed-file/line thresholds.

## Workflow

1. `prepare_run` requires a clean Git repository and records the exact commit, specification, route, and approval hash. It invokes no model.
2. The user reviews the route and supplies `APPROVE <run-id>`.
3. `execute_run` creates detached Git worktrees and runs read-only exploration/advice, implementation, deterministic verification, and independent review.
4. The user reads candidate summaries and exact patches.
5. `apply_candidate` requires the approval phrase again and refuses stale HEADs, dirty repositories, failed checks, and failed or unparseable reviews.

Approvals expire. Run execution and patch application use atomic locks. `cancel_run` requests cancellation at the next lane boundary; `resume_run` resets a failed run and issues a fresh expiring approval. Verification commands must start with an executable in `security.allowedVerificationExecutables` and have a configured timeout.

Run records and candidate patches live under `~/.agency/orchestrator`, outside target repositories. Agency Copilot accounting records tokens, AIU, premium requests, and per-session AI-credit limits. The system never converts those units into invented dollars.

## Benchmark Against Auto

Create and edit a benchmark manifest:

```powershell
node dist/src/index.js benchmark-sample benchmark.yaml
node dist/src/index.js benchmark benchmark.yaml benchmark-result.json
```

For each task, the runner creates two detached worktrees from the same clean commit. The Auto lane uses `agency copilot --model auto`; the orchestrator lane uses the selected preset. Both receive the same objective, declared scope, constraints, acceptance commands, and per-session credit cap.

Set `infrastructureRetries` to retry transient DNS, authentication-validation, connection, service, and rate-limit failures symmetrically. Exhausted transient failures are reported as `inconclusive`, not as model-quality failures. Lane order alternates by task to reduce time/order bias.

Benchmark manifests accept code-change tasks only. Repository and remote operations such as `git push` are intentionally rejected from benchmarking because replaying side effects in two lanes would be unsafe and would not produce a meaningful comparison.

The result records emitted AI credits, nano-AIU, premium requests, input/output/cache tokens, wall time, model-call count, first-attempt acceptance, escalations, retries, patch size, and acceptance output. `defectsAfterCompletion` is the number of failing `postCompletionChecks`; those checks are withheld from both implementation prompts. `humanInterventions` is zero because both benchmark lanes run non-interactively. Missing Agency metrics are omitted rather than estimated. The manifest supplies a finished specification, so the harness measures execution lanes and does not include the interactive architect session that originally wrote the specification; report that cost separately when evaluating total user workflow cost.

Use `git diff HEAD --check` rather than `git diff --check` in post-completion checks. The former inspects both staged and unstaged candidate changes, keeping Auto and orchestrator scoring equivalent after three-way patch application.

## Development

```powershell
npm test
npm run check
npm run build
```

VS Code can start the stdio server from `.vscode/mcp.json` for MCP debugging.