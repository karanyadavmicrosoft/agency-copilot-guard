import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { runWorker } from "./adapters.js";
import { discoverAvailableModels, validateRouteModels } from "./capabilities.js";
import { classifyTask } from "./classification.js";
import { loadConfig } from "./config.js";
import { applyPatch, candidateWorktreePath, capturePatch, createWorktree, enforcePatchGuards, inspectRepository, removeWorktree } from "./git.js";
import { planRoute } from "./routing.js";
import { renderImplementationPrompt } from "./prompts.js";
import { acquireRunLock, assertNotCancelled, consumeRunApproval, createRunIdentity, isCancellationRequested, loadRun, runDirectory, saveRun, stateRoot } from "./state.js";
import { runVerification } from "./verification.js";
function renderSpec(spec) {
    return [
        `OBJECTIVE\n${spec.objective}`,
        `FILES\n${spec.files.map((item) => `- ${item}`).join("\n") || "- Determine from the objective"}`,
        `INTERFACES\n${spec.interfaces.map((item) => `- ${item}`).join("\n") || "- None specified"}`,
        `CONSTRAINTS\n${spec.constraints.map((item) => `- ${item}`).join("\n") || "- Preserve existing behavior outside the objective"}`,
        `VERIFICATION\n${spec.verification.map((item) => `- ${item}`).join("\n") || "- No command configured"}`,
        `OPERATIONS\n${spec.operations?.map((item) => `- ${item}`).join("\n") || "- None"}`,
    ].join("\n\n");
}
function bounded(value, maximum = 30_000) {
    return value.length <= maximum ? value : `${value.slice(0, maximum)}\n[truncated]`;
}
function parseReview(worker) {
    const match = worker.output.match(/\{[\s\S]*\}/);
    if (!match)
        return undefined;
    try {
        const value = JSON.parse(match[0]);
        if ((value.verdict !== "pass" && value.verdict !== "fail") || typeof value.summary !== "string" || !Array.isArray(value.findings))
            return undefined;
        return { verdict: value.verdict, summary: value.summary, findings: value.findings.map(String) };
    }
    catch {
        return undefined;
    }
}
export async function prepareRun(input) {
    const repository = await inspectRepository(input.repositoryPath);
    const config = await loadConfig(repository.root, input.configPath);
    const verification = input.spec.verification.length > 0 ? input.spec.verification : config.verification;
    const spec = { ...input.spec, verification };
    const classification = classifyTask(spec, input.risk);
    if (classification.category === "operation" && (spec.operations?.length ?? 0) === 0) {
        throw new Error("Operational tasks require exact operations commands; repository and remote side effects are never inferred from prose.");
    }
    const plan = planRoute(config, classification, spec.verification);
    const availableModels = input.availableModels ?? await discoverAvailableModels(repository.root);
    validateRouteModels(config, plan, availableModels);
    const identity = createRunIdentity();
    const now = new Date().toISOString();
    const record = {
        id: identity.id,
        createdAt: now,
        updatedAt: now,
        status: "prepared",
        repository,
        risk: classification.risk,
        preset: config.preset,
        classification,
        spec,
        config,
        plan,
        candidates: [],
        escalationCount: 0,
        retryCount: 0,
    };
    await saveRun(record);
    return { record };
}
async function runReadOnlyRole(record, roleName, context = "") {
    const role = record.config.roles[roleName];
    const prompt = roleName === "explore"
        ? `Read the repository and return concise factual evidence needed to implement this specification. Do not modify files.\n\n${renderSpec(record.spec)}`
        : `Give one decisive read-only architecture verdict for this specification. Name the controlling risk. Do not modify files.\n\n${renderSpec(record.spec)}\n\nEVIDENCE\n${bounded(context)}`;
    const logs = join(runDirectory(record.id), roleName);
    await mkdir(logs, { recursive: true });
    return runWorker(role, prompt, record.repository.root, logs, () => isCancellationRequested(record.id));
}
function verificationOptions(record) {
    return {
        timeoutMs: record.config.security.verificationTimeoutSeconds * 1000,
        allowedExecutables: record.config.security.allowedVerificationExecutables,
        shouldCancel: () => isCancellationRequested(record.id),
    };
}
function needsReview(record, metrics, verification) {
    const reasons = [];
    if (record.plan.reviewPolicy === "always")
        reasons.push("route requires independent review");
    if (verification.length === 0)
        reasons.push("no deterministic verification ran");
    if (verification.some((item) => !item.passed))
        reasons.push("deterministic verification failed");
    if (metrics.filesChanged >= record.config.adaptive.reviewChangedFiles)
        reasons.push("changed-file threshold reached");
    if (metrics.linesAdded + metrics.linesDeleted >= record.config.adaptive.reviewChangedLines)
        reasons.push("changed-line threshold reached");
    return { required: record.plan.reviewPolicy === "always" || (record.plan.reviewPolicy === "conditional" && reasons.length > 0), reasons };
}
function mergeGuardReports(reports) {
    const unique = (values) => [...new Set(values)].sort();
    return {
        revertedOutOfScopeFiles: unique(reports.flatMap((report) => report.revertedOutOfScopeFiles)),
        hygieneIssuesBefore: unique(reports.flatMap((report) => report.hygieneIssuesBefore)),
        hygieneFixedFiles: unique(reports.flatMap((report) => report.hygieneFixedFiles)),
        hygieneIssuesAfter: unique(reports.flatMap((report) => report.hygieneIssuesAfter)),
    };
}
async function repairCandidate(record, worktree, verification, candidateDirectory, guardReports) {
    const workers = [];
    for (let attempt = 1; attempt <= record.plan.maxRepairAttempts && verification.some((item) => !item.passed); attempt += 1) {
        await assertNotCancelled(record.id);
        record.retryCount += 1;
        record.escalationCount += 1;
        const prompt = [
            "Repair the current implementation in this isolated worktree. Do not rewrite unrelated code.",
            renderSpec(record.spec),
            `FAILING VERIFICATION\n${bounded(JSON.stringify(verification), 30_000)}`,
            "Run the relevant verification after the repair if tools permit. Do not commit.",
        ].join("\n\n");
        const worker = await runWorker(record.config.roles.repair, prompt, worktree, join(candidateDirectory, `repair-${attempt}`), () => isCancellationRequested(record.id));
        workers.push(worker);
        guardReports.push(await enforcePatchGuards(worktree, record.spec.files));
        if (worker.status !== "complete")
            break;
        verification.splice(0, verification.length, ...(await runVerification(record.spec.verification, worktree, verificationOptions(record))));
    }
    return workers;
}
async function runCandidate(record, roleName, worktree) {
    const candidateId = roleName === "implementAlt" ? "alternate" : "primary";
    const candidateDirectory = join(runDirectory(record.id), "candidates", candidateId);
    await mkdir(candidateDirectory, { recursive: true });
    try {
        const context = [record.evidence?.output, record.advice?.output].filter(Boolean).join("\n\n");
        const prompt = context ? `${renderImplementationPrompt(record.spec)}\nContext: ${bounded(context, 8_000)}` : renderImplementationPrompt(record.spec);
        const worker = await runWorker(record.config.roles[roleName], prompt, worktree, join(candidateDirectory, "worker"), () => isCancellationRequested(record.id));
        if (worker.status !== "complete") {
            throw new Error(`${candidateId} worker ${worker.status} using model '${worker.model}': ${worker.stderr || worker.output || `exit code ${worker.exitCode}`}`);
        }
        const guardReports = [await enforcePatchGuards(worktree, record.spec.files)];
        const verification = worker.status === "complete" ? await runVerification(record.spec.verification, worktree, verificationOptions(record)) : [];
        const repairWorkers = worker.status === "complete" ? await repairCandidate(record, worktree, verification, candidateDirectory, guardReports) : [];
        const guards = mergeGuardReports(guardReports);
        const patchPath = join(candidateDirectory, "candidate.patch");
        const captured = await capturePatch(worktree, patchPath);
        if (!captured.patch.trim())
            throw new Error(`${candidateId} produced no changes.`);
        const reviewDecision = needsReview(record, captured.metrics, verification);
        let reviewWorker;
        if (reviewDecision.required) {
            record.escalationCount += 1;
            const reviewPrompt = [
                "Review the staged implementation in this worktree against the specification. Do not modify files.",
                "Return only JSON: {\"verdict\":\"pass|fail\",\"summary\":\"...\",\"findings\":[\"...\"]}.",
                "Use fail for any correctness defect, missing required behavior, or missing risk-appropriate test.",
                renderSpec(record.spec),
                `ESCALATION REASONS\n${reviewDecision.reasons.join("\n")}`,
                `DETERMINISTIC VERIFICATION\n${JSON.stringify(verification)}`,
                `PATCH SUMMARY\n${captured.summary}`,
                `PATCH\n${bounded(captured.patch, 100_000)}`,
            ].join("\n\n");
            reviewWorker = await runWorker(record.config.roles.review, reviewPrompt, worktree, join(candidateDirectory, "review"), () => isCancellationRequested(record.id));
        }
        const review = reviewWorker ? parseReview(reviewWorker) : undefined;
        if (reviewDecision.required && !review)
            reviewDecision.reasons.push("mandatory review output was not valid verdict JSON");
        return {
            id: candidateId,
            role: roleName,
            patchPath,
            patchSummary: captured.summary,
            patchMetrics: captured.metrics,
            worker,
            verification,
            reviewRequired: reviewDecision.required,
            escalationReasons: reviewDecision.reasons,
            repairWorkers,
            guards,
            reviewWorker,
            review,
        };
    }
    finally {
        await removeWorktree(record.repository.root, worktree);
    }
}
export async function executeRun(id) {
    const record = await loadRun(id);
    if (record.status !== "prepared")
        throw new Error(`Run ${id} is ${record.status}, not prepared.`);
    const releaseLock = await acquireRunLock(id, record.config.adaptive.lockStaleMinutes);
    try {
        await consumeRunApproval(id, "execute");
        const currentRepository = await inspectRepository(record.repository.root);
        if (currentRepository.head !== record.repository.head)
            throw new Error("Repository HEAD changed since preparation; prepare a new run.");
        record.status = "executing";
        await saveRun(record);
        await assertNotCancelled(record.id);
        if (record.classification.category === "operation") {
            const commands = validateOperationCommands(record);
            record.operationResults = await runVerification(commands, record.repository.root, {
                timeoutMs: record.config.security.verificationTimeoutSeconds * 1000,
                allowedExecutables: record.config.security.allowedVerificationExecutables,
                shouldCancel: () => isCancellationRequested(record.id),
            });
            if (record.operationResults.length !== commands.length || record.operationResults.some((item) => !item.passed)) {
                throw new Error(`Operation failed: ${JSON.stringify(record.operationResults)}`);
            }
            record.operationVerification = await runVerification(record.spec.verification, record.repository.root, verificationOptions(record));
            if (record.operationVerification.length === 0 || record.operationVerification.some((item) => !item.passed)) {
                throw new Error(`Operation verification failed: ${JSON.stringify(record.operationVerification)}`);
            }
            record.status = "completed";
            await saveRun(record);
            return record;
        }
        if (record.plan.runExplore) {
            record.evidence = await runReadOnlyRole(record, "explore");
            if (record.evidence.status !== "complete")
                throw new Error(`Explore lane ${record.evidence.status}: ${record.evidence.stderr}`);
        }
        await assertNotCancelled(record.id);
        if (record.plan.runAdvisor) {
            record.advice = await runReadOnlyRole(record, "advisor", record.evidence?.output ?? "No separate exploration lane was required.");
            if (record.advice.status !== "complete")
                throw new Error(`Advisor lane ${record.advice.status}: ${record.advice.stderr}`);
        }
        const primaryRole = record.classification.category === "mechanical" ? "mechanical" : "implement";
        const roles = record.plan.raceImplementations ? [primaryRole, "implementAlt"] : [primaryRole];
        const worktrees = new Map();
        for (const role of roles) {
            const candidateId = role === "implementAlt" ? "alternate" : "primary";
            const worktree = candidateWorktreePath(stateRoot(), record.id, candidateId);
            await createWorktree(record.repository, worktree);
            worktrees.set(role, worktree);
        }
        record.candidates = await Promise.all(roles.map((role) => runCandidate(record, role, worktrees.get(role))));
        await assertNotCancelled(record.id);
        record.status = "completed";
        await saveRun(record);
        return record;
    }
    catch (error) {
        const latest = await loadRun(id);
        record.cancelRequestedAt = latest.cancelRequestedAt;
        record.status = "failed";
        const message = error instanceof Error ? error.message : String(error);
        record.error = record.cancelRequestedAt ? `cancelled: ${message}` : message;
        await saveRun(record);
        return record;
    }
    finally {
        await releaseLock();
    }
}
export async function applyCandidate(id, candidateId) {
    const record = await loadRun(id);
    if (record.status !== "completed")
        throw new Error(`Run ${id} is ${record.status}, not completed.`);
    const releaseLock = await acquireRunLock(id, record.config.adaptive.lockStaleMinutes);
    try {
        const approval = await consumeRunApproval(id, "apply", candidateId);
        const candidate = record.candidates.find((item) => item.id === candidateId);
        if (!candidate)
            throw new Error(`Candidate ${candidateId} does not exist.`);
        if (candidate.worker.status !== "complete")
            throw new Error("Candidate worker did not complete successfully.");
        if (candidate.reviewRequired && (!candidate.review || candidate.review.verdict !== "pass"))
            throw new Error("Candidate did not receive a parseable passing independent review.");
        if (!approval.allowUnverified && candidate.verification.length === 0) {
            throw new Error("No deterministic verification was configured. Re-approve from the local CLI with --allow-unverified only after reviewing the patch.");
        }
        if (candidate.verification.some((result) => !result.passed))
            throw new Error("Candidate has failing deterministic verification.");
        await applyPatch(record.repository, candidate.patchPath);
        record.status = "applied";
        record.selectedCandidateId = candidateId;
        await saveRun(record);
        return record;
    }
    finally {
        await releaseLock();
    }
}
export async function readCandidatePatch(id, candidateId) {
    const record = await loadRun(id);
    const candidate = record.candidates.find((item) => item.id === candidateId);
    if (!candidate)
        throw new Error(`Candidate ${candidateId} does not exist.`);
    return readFile(candidate.patchPath, "utf8");
}
function validateOperationCommands(record) {
    const commands = record.spec.operations ?? [];
    for (const command of commands) {
        const normalized = command.trim().replace(/\s+/g, " ");
        if (!record.config.security.allowedOperationPrefixes.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix} `))) {
            throw new Error(`Operation command is not allowlisted: ${command}`);
        }
        const lower = normalized.toLowerCase();
        const forbidden = record.config.security.forbiddenOperationArguments.find((value) => lower.includes(value.toLowerCase()));
        if (forbidden)
            throw new Error(`Operation command contains forbidden argument '${forbidden}': ${command}`);
    }
    return commands;
}
//# sourceMappingURL=orchestrator.js.map