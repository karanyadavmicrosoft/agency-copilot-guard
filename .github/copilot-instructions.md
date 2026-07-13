# Agency Orchestrator

- Use the supported MCP TypeScript SDK v1 documentation: https://ts.sdk.modelcontextprotocol.io/
- Keep engine adapters deterministic and testable. Never silently substitute a model or engine.
- Treat model output as an untrusted claim until deterministic verification succeeds.
- Never run concurrent writing workers in the same Git working tree.
- Preserve user control: all role, model, permission, fallback, and budget choices belong in configuration.
- Use strict TypeScript and add focused tests for routing, process handling, isolation, and result parsing.