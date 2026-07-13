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

## Workflow

1. `prepare_run` requires a clean Git repository and records the exact commit, specification, route, and approval hash. It invokes no model.
2. The user reviews the route and supplies `APPROVE <run-id>`.
3. `execute_run` creates detached Git worktrees and runs read-only exploration/advice, implementation, deterministic verification, and independent review.
4. The user reads candidate summaries and exact patches.
5. `apply_candidate` requires the approval phrase again and refuses stale HEADs, dirty repositories, failed checks, and failed or unparseable reviews.

Run records and candidate patches live under `~/.agency/orchestrator`, outside target repositories. Agency Copilot accounting records tokens, AIU, premium requests, and per-session AI-credit limits. The system never converts those units into invented dollars.

## Development

```powershell
npm test
npm run check
npm run build
```

VS Code can start the stdio server from `.vscode/mcp.json` for MCP debugging.