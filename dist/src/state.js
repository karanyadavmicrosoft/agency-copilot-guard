import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { agencyGuardUserHome } from "./config.js";
export function stateRoot() {
    return process.env.AGENCY_GUARD_HOME ?? process.env.AGENCY_ORCHESTRATOR_HOME ?? join(agencyGuardUserHome(), ".agency", "guard");
}
export function createRunIdentity() {
    return { id: randomUUID() };
}
function approvalPath(id, action) {
    return join(runDirectory(id), `approval-${action}.json`);
}
async function approvalKey() {
    const root = stateRoot();
    const path = join(root, "approval.key");
    await mkdir(root, { recursive: true });
    try {
        return Buffer.from((await readFile(path, "utf8")).trim(), "hex");
    }
    catch (error) {
        if (error.code !== "ENOENT")
            throw error;
    }
    const key = randomBytes(32);
    try {
        const handle = await open(path, "wx", 0o600);
        try {
            await handle.writeFile(`${key.toString("hex")}\n`, "utf8");
        }
        finally {
            await handle.close();
        }
        return key;
    }
    catch (error) {
        if (error.code !== "EEXIST")
            throw error;
        return Buffer.from((await readFile(path, "utf8")).trim(), "hex");
    }
}
function signApproval(payload, key) {
    return createHmac("sha256", key).update(JSON.stringify(payload), "utf8").digest("hex");
}
export async function grantRunApproval(id, action, candidateId, allowUnverified = false) {
    const record = await loadRun(id);
    if (action === "execute" && record.status !== "prepared")
        throw new Error(`Run ${id} is ${record.status}, not prepared.`);
    if (action === "apply") {
        if (record.status !== "completed")
            throw new Error(`Run ${id} is ${record.status}, not completed.`);
        if (!candidateId || !record.candidates.some((candidate) => candidate.id === candidateId)) {
            throw new Error(`Candidate ${candidateId ?? ""} does not exist.`);
        }
    }
    const payload = {
        version: 1,
        runId: id,
        action,
        ...(candidateId ? { candidateId } : {}),
        ...(allowUnverified ? { allowUnverified: true } : {}),
        expiresAt: new Date(Date.now() + record.config.adaptive.approvalTtlMinutes * 60_000).toISOString(),
        nonce: randomUUID(),
    };
    const stored = { ...payload, signature: signApproval(payload, await approvalKey()) };
    await writeFile(approvalPath(id, action), `${JSON.stringify(stored, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}
export async function consumeRunApproval(id, action, candidateId) {
    const path = approvalPath(id, action);
    let stored;
    try {
        stored = JSON.parse(await readFile(path, "utf8"));
    }
    catch (error) {
        if (error.code === "ENOENT") {
            throw new Error(`Run ${id} is not approved for ${action}. Use the agency-guard CLI from your terminal.`);
        }
        throw error;
    }
    const { signature, ...payload } = stored;
    const expected = Buffer.from(signApproval(payload, await approvalKey()), "hex");
    const actual = Buffer.from(signature ?? "", "hex");
    const validSignature = expected.length === actual.length && timingSafeEqual(expected, actual);
    if (!validSignature || payload.version !== 1 || payload.runId !== id || payload.action !== action) {
        throw new Error(`Run ${id} has an invalid ${action} approval.`);
    }
    if (Date.now() > Date.parse(payload.expiresAt))
        throw new Error(`Run ${id} ${action} approval expired.`);
    if ((candidateId ?? undefined) !== (payload.candidateId ?? undefined)) {
        throw new Error(`Run ${id} approval does not authorize candidate ${candidateId ?? ""}.`);
    }
    await rm(path, { force: true });
    return { allowUnverified: payload.allowUnverified === true };
}
export function runDirectory(id) {
    return join(stateRoot(), "runs", id);
}
export async function saveRun(record) {
    record.updatedAt = new Date().toISOString();
    const directory = runDirectory(record.id);
    await mkdir(directory, { recursive: true });
    const path = join(directory, "run.json");
    const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    await rename(temporary, path);
}
export async function loadRun(id) {
    if (!/^[0-9a-f-]{36}$/i.test(id))
        throw new Error("Invalid run id.");
    return JSON.parse(await readFile(join(runDirectory(id), "run.json"), "utf8"));
}
export async function acquireRunLock(id, staleMinutes) {
    const directory = runDirectory(id);
    await mkdir(directory, { recursive: true });
    const path = join(directory, "run.lock");
    try {
        const existing = await stat(path);
        if (Date.now() - existing.mtimeMs > staleMinutes * 60_000) {
            let ownerAlive = true;
            try {
                const owner = JSON.parse(await readFile(path, "utf8"));
                if (!owner.pid)
                    ownerAlive = false;
                else
                    process.kill(owner.pid, 0);
            }
            catch {
                ownerAlive = false;
            }
            if (!ownerAlive)
                await rm(path, { force: true });
        }
    }
    catch (error) {
        if (error.code !== "ENOENT")
            throw error;
    }
    const token = randomUUID();
    let handle;
    try {
        handle = await open(path, "wx");
        await handle.writeFile(JSON.stringify({ pid: process.pid, token, acquiredAt: new Date().toISOString() }));
    }
    catch (error) {
        if (error.code === "EEXIST")
            throw new Error(`Run ${id} is already active.`);
        throw error;
    }
    finally {
        await handle?.close();
    }
    const heartbeat = setInterval(() => {
        const now = new Date();
        void utimes(path, now, now).catch(() => undefined);
    }, Math.max(1_000, Math.min(30_000, staleMinutes * 15_000)));
    heartbeat.unref();
    return async () => {
        clearInterval(heartbeat);
        try {
            const owner = JSON.parse(await readFile(path, "utf8"));
            if (owner.token === token)
                await rm(path, { force: true });
        }
        catch (error) {
            if (error.code !== "ENOENT")
                throw error;
        }
    };
}
export async function requestCancellation(id) {
    const record = await loadRun(id);
    if (record.status !== "executing")
        throw new Error(`Run ${id} is ${record.status}, not executing.`);
    record.cancelRequestedAt = new Date().toISOString();
    await saveRun(record);
    return record;
}
export async function assertNotCancelled(id) {
    const record = await loadRun(id);
    if (record.cancelRequestedAt)
        throw new Error(`Run ${id} was cancelled at ${record.cancelRequestedAt}.`);
}
export async function resumeFailedRun(id) {
    const record = await loadRun(id);
    if (record.status !== "failed")
        throw new Error(`Run ${id} is ${record.status}, not failed.`);
    record.status = "prepared";
    record.error = undefined;
    record.cancelRequestedAt = undefined;
    record.candidates = [];
    record.operationResults = undefined;
    record.operationVerification = undefined;
    await saveRun(record);
    return record;
}
export async function isCancellationRequested(id) {
    return Boolean((await loadRun(id)).cancelRequestedAt);
}
//# sourceMappingURL=state.js.map