# Agency Guard

Agency Guard is an experimental assurance layer for Agency Copilot. Copilot Auto can choose routine implementation models; you retain per-phase model control, deterministic verification, isolated candidate patches, terminal-only approvals, and emitted usage insights.

It does not claim to be cheaper than plain Auto. The repeated benchmark found equal functional quality on the tested repairs, but no reliable cost or speed advantage. See [BENCHMARK_REPORT.md](BENCHMARK_REPORT.md).

## Requirements

- Agency CLI with `agency copilot` available: <https://aka.ms/agency>
- Node.js 20 or newer
- Git
- Access to the models configured for your Agency Copilot account

Agency currently exposes personal custom agents and stdio MCP servers, not a plugin marketplace. Agency Guard packages those supported integration points into one installer.

## Install

Install and register Agency Guard:

```powershell
npm install -g https://github.com/karanyadavmicrosoft/agency-copilot-guard/releases/download/v0.2.3/agency-copilot-guard-0.2.3.tgz
agency-guard install
```

Then start it from any Git repository:

```powershell
agency-guard start
```

If you do not want a global install, prefix every terminal command with the pinned npx package:

```powershell
npx -y https://github.com/karanyadavmicrosoft/agency-copilot-guard/releases/download/v0.2.3/agency-copilot-guard-0.2.3.tgz install
npx -y https://github.com/karanyadavmicrosoft/agency-copilot-guard/releases/download/v0.2.3/agency-copilot-guard-0.2.3.tgz start
npx -y https://github.com/karanyadavmicrosoft/agency-copilot-guard/releases/download/v0.2.3/agency-copilot-guard-0.2.3.tgz approve <run-id>
```

The installer preserves unrelated MCP entries and creates:

- `~/.copilot/agents/agency-guard.md`
- `~/.copilot/mcp-config.json` entry `agency-guard`
- `~/.agency/guard.yaml`

The MCP entry uses Agency's verified `agency mcp npx --package ...` integration and is pinned to the immutable tarball attached to this release.

## Model Control

These commands run entirely in your terminal. They read and write `~/.agency/guard.yaml` directly, without invoking Agency Copilot, so changing models or presets costs no tokens and triggers no model reasoning.

Show every phase and its configured model:

```powershell
agency-guard models
```

List model IDs currently returned by Agency Copilot:

```powershell
agency-guard models available
```

Set any phase to a model ID or `auto`:

```powershell
agency-guard models set architect claude-opus-4.8
agency-guard models set implement auto
agency-guard models set repair auto
agency-guard models set advisor gpt-5.6-sol
agency-guard models set review claude-sonnet-4.6
```

Reset one phase to the package default:

```powershell
agency-guard models reset review
```

Available phases are `architect`, `explore`, `mechanical`, `implement`, `repair`, `implementAlt`, `advisor`, and `review`. Model availability is checked before execution. Agency Guard does not silently substitute configured model IDs.

Inspect the effective configuration or its path:

```powershell
agency-guard config
agency-guard config path
```

## Assurance Presets

```powershell
agency-guard preset
agency-guard preset guarded-auto
agency-guard preset economy
agency-guard preset assurance
agency-guard preset critical
```

- `guarded-auto`: Auto implementation with deterministic guards and evidence-based escalation.
- `economy`: minimum optional lanes.
- `balanced`: conditional review and bounded repair.
- `assurance`: mandatory exploration and review.
- `critical`: premium advice, isolated competing implementations, and review.
- `manual`: user-controlled models with risk-driven lane selection.

## Approval Flow

Agency Guard deliberately separates conversation from authorization.

1. In Agency Copilot, ask Agency Guard to implement a change.
2. It prepares a route and gives you a run ID without invoking a model.
3. Review the route, then approve execution in your terminal:

   ```powershell
   agency-guard approve <run-id>
   ```

4. Return to Agency Copilot and confirm. It creates and verifies isolated candidate patches.
5. Review the exact patch and choose a candidate.
6. Approve that candidate in your terminal:

   ```powershell
   agency-guard approve-apply <run-id> <candidate-id>
   ```

Each approval is signed locally, action-specific, expires, and is consumed once. MCP tools cannot mint approvals. Applying without deterministic verification additionally requires `--allow-unverified` on the local approval command.

## Usage Insights

Show recent runs:

```powershell
agency-guard insights
agency-guard insights <run-id>
agency-guard insights --json
```

You can also ask Agency Guard in chat for insights. Reports include only metrics Agency emitted:

- Requested and resolved models
- Model-call count
- Input, output, cache-read, cache-write, and reasoning tokens
- nano-AIU and premium requests
- Model duration, retries, and escalations
- Verification results and changed files

Missing metrics are reported as unavailable, never estimated or converted into invented currency.

## Safety Model

- Workers modify detached Git worktrees, not the target branch.
- Declared-file scope is re-enforced after implementation and every repair attempt.
- Out-of-scope files are reverted before verification and patch capture.
- Verification commands are parsed and spawned directly without a command shell.
- The user owns executable and operation allowlists; repository config cannot broaden them.
- Default repository operations are read-only: `git status`, `git log`, and `git diff`.
- Patch application refuses stale commits and dirty target repositories.

Worktrees are not an operating-system sandbox. Agency Copilot workers retain whatever filesystem and network access Agency itself grants. Use trusted repositories and verification commands. See [SECURITY.md](SECURITY.md).

## Diagnostics And Removal

```powershell
agency-guard doctor
agency-guard uninstall
agency-guard uninstall --purge
```

Normal uninstall preserves configuration and run history. `--purge` removes them.

## Benchmarking

The repository includes a paired Auto-versus-Guard benchmark with immutable worktrees, alternating lane order, hidden checks, model attribution, retries, and signed checkpoint resume:

```powershell
agency-guard benchmark-sample benchmark.yaml
agency-guard benchmark benchmark.yaml benchmark-result.json
```

The included QuixBugs result is evidence for the tested workload, not a universal cost or quality guarantee.

## Development

```powershell
npm ci
npm run check
npm test
npm run build
npm pack --dry-run
```

Licensed under MIT.
