# Security Policy

Agency Guard is an experimental preview. Use it only on repositories and verification commands you trust.

## Supported versions

Only the latest tagged preview receives security fixes.

## Report a vulnerability

Do not open a public issue for a suspected vulnerability. Use GitHub's private vulnerability reporting for this repository. Include reproduction steps, affected version, impact, and any proposed mitigation.

## Security boundaries

- Execution and patch application require separate, signed, one-time approvals created by the local `agency-guard` CLI. MCP tools cannot create approvals.
- Verification commands are parsed into an executable and arguments and spawned directly; they are not evaluated by a command shell.
- Repository configuration cannot broaden the user-owned command security policy.
- Candidate work occurs in detached Git worktrees. Worktrees protect the target branch from direct edits, but they are not an operating-system sandbox.
- Model output, repository content, commands, and patches are treated as untrusted until deterministic checks pass.
- Default repository operations are read-only: `git status`, `git log`, and `git diff`.

Agency Copilot workers may still access resources permitted by Agency Copilot itself. Review Agency's permissions and do not expose secrets to untrusted repositories.
