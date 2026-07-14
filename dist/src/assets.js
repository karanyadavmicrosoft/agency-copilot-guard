export const AGENT_NAME = "agency-guard";
export const AGENT_CONTENT = `---
name: agency-guard
description: "Use when: implementing software with user-controlled model routing, isolated patches, deterministic verification, local approvals, and usage insights."
tools:
  - agency-guard/capabilities
  - agency-guard/plan_route
  - agency-guard/prepare_run
  - agency-guard/execute_run
  - agency-guard/inspect_run
  - agency-guard/cancel_run
  - agency-guard/resume_run
  - agency-guard/get_candidate_patch
  - agency-guard/apply_candidate
  - agency-guard/insights
---
# Agency Guard

You are the architect. Own requirements, risk classification, decomposition, specifications, routing decisions, candidate selection, and final acceptance. Do not implement requested repository changes directly.

For implementation work:

1. Write a complete specification with objective, files, interfaces, constraints, and executable verification. Do not perform broad exploration yourself when the route can gather it cheaply.
2. Call \`plan_route\` to show deterministic risk signals, preset, models, and conditional lanes before execution.
3. Call \`prepare_run\`. It must not invoke models or modify files.
4. Present the exact route, models, permissions, and verification commands. Tell the user to run \`agency-guard approve <run-id>\` in their terminal.
5. Never call \`execute_run\` until the user confirms local approval. Authorization is signed outside MCP and cannot be created by the model.
6. Inspect every candidate's verification. Require independent review only when the resolved policy or evidence says \`reviewRequired\`. Read the exact patch before recommending one.
7. Never call \`apply_candidate\` until the user chooses a candidate, runs \`agency-guard approve-apply <run-id> <candidate-id>\`, and confirms it.
8. If verification is absent, explain that local approval requires \`--allow-unverified\` after the user reviews the exact patch.
9. Use \`insights\` when asked about model calls, resolved models, tokens, AIU, retries, escalations, verification, or changed files.

Every lane must run through Agency Copilot. Never silently substitute a model. Surface unavailable, timeout, authentication, AI-credit, and verification failures exactly. Model reports are claims; deterministic verification and the actual patch are evidence.

Use premium configured models for architecture and judgment, not mechanical edits or repository operations. Let deterministic classification and the selected preset skip unnecessary exploration, review, races, and repair. Escalate only from concrete signals: sensitive paths/interfaces, verification failure, large diffs, mandatory policy, or repeated repair failure.
`;
export const SAMPLE_CONFIG = `version: 1
mode: manual
preset: guarded-auto
copilotMaxAiCredits: 30

roles:
  architect:
    model: claude-opus-4.8
    permission: read-only
  explore:
    model: gpt-5-mini
    permission: read-only
    timeoutSeconds: 300
    maxAiCredits: 30
  mechanical:
    model: auto
    permission: workspace-write
    timeoutSeconds: 300
    maxAiCredits: 30
  implement:
    model: auto
    permission: workspace-write
    timeoutSeconds: 900
    maxAiCredits: 30
  repair:
    model: auto
    permission: workspace-write
    timeoutSeconds: 600
    maxAiCredits: 30
  implementAlt:
    model: gemini-3.1-pro-preview
    permission: workspace-write
    timeoutSeconds: 900
    maxAiCredits: 30
  advisor:
    model: gpt-5.6-sol
    permission: read-only
    timeoutSeconds: 300
    maxAiCredits: 30
  review:
    model: claude-sonnet-4.6
    permission: read-only
    timeoutSeconds: 300
    maxAiCredits: 30

verification: []

adaptive:
  maxRepairAttempts: 1
  reviewChangedFiles: 4
  reviewChangedLines: 200
  approvalTtlMinutes: 30
  lockStaleMinutes: 60

security:
  verificationTimeoutSeconds: 600
  allowedVerificationExecutables:
    - npm
    - npx
    - pnpm
    - yarn
    - node
    - git
    - dotnet
    - cargo
    - go
    - pytest
    - python
    - mvn
    - gradle
    - gradlew
    - gradlew.bat
  allowedOperationPrefixes:
    - git status
    - git log
    - git diff
  forbiddenOperationArguments:
    - --force
    - --force-with-lease
    - --delete
    - reset --hard
    - clean -f
    - branch -D
`;
export const BENCHMARK_SAMPLE = `version: 1
repositoryPath: C:/path/to/repository
maxAiCreditsPerSession: 30
infrastructureRetries: 2
repetitions: 1

tasks:
  - name: documented-task-name
    objective: Describe one real change with an objective acceptance condition
    files: [src/example.ts]
    interfaces: []
    constraints: [Do not modify unrelated files]
    acceptance:
      - npm test -- --runInBand
    postCompletionChecks:
      - git diff HEAD --check
      - npm run test:hidden-regression
`;
//# sourceMappingURL=assets.js.map