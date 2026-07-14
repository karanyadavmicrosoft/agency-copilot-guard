import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { agencyGuardUserHome } from "./config.js";
import type { RunRecord } from "./types.js";

export function stateRoot(): string {
  return process.env.AGENCY_GUARD_HOME ?? process.env.AGENCY_ORCHESTRATOR_HOME ?? join(agencyGuardUserHome(), ".agency", "guard");
}

export function createRunIdentity(): { id: string } {
  return { id: randomUUID() };
}

type ApprovalAction = "execute" | "apply";

interface ApprovalPayload {
  version: 1;
  runId: string;
  action: ApprovalAction;
  candidateId?: string;
  allowUnverified?: boolean;
  expiresAt: string;
  nonce: string;
}

interface StoredApproval extends ApprovalPayload {
  signature: string;
}

function approvalPath(id: string, action: ApprovalAction): string {
  return join(runDirectory(id), `approval-${action}.json`);
}

async function approvalKey(): Promise<Buffer> {
  const root = stateRoot();
  const path = join(root, "approval.key");
  await mkdir(root, { recursive: true });
  try {
    return Buffer.from((await readFile(path, "utf8")).trim(), "hex");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const key = randomBytes(32);
  try {
    const handle = await open(path, "wx", 0o600);
    try { await handle.writeFile(`${key.toString("hex")}\n`, "utf8"); } finally { await handle.close(); }
    return key;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return Buffer.from((await readFile(path, "utf8")).trim(), "hex");
  }
}

function signApproval(payload: ApprovalPayload, key: Buffer): string {
  return createHmac("sha256", key).update(JSON.stringify(payload), "utf8").digest("hex");
}

export async function grantRunApproval(id: string, action: ApprovalAction, candidateId?: string, allowUnverified = false): Promise<void> {
  const record = await loadRun(id);
  if (action === "execute" && record.status !== "prepared") throw new Error(`Run ${id} is ${record.status}, not prepared.`);
  if (action === "apply") {
    if (record.status !== "completed") throw new Error(`Run ${id} is ${record.status}, not completed.`);
    if (!candidateId || !record.candidates.some((candidate) => candidate.id === candidateId)) {
      throw new Error(`Candidate ${candidateId ?? ""} does not exist.`);
    }
  }
  const payload: ApprovalPayload = {
    version: 1,
    runId: id,
    action,
    ...(candidateId ? { candidateId } : {}),
    ...(allowUnverified ? { allowUnverified: true } : {}),
    expiresAt: new Date(Date.now() + record.config.adaptive.approvalTtlMinutes * 60_000).toISOString(),
    nonce: randomUUID(),
  };
  const stored: StoredApproval = { ...payload, signature: signApproval(payload, await approvalKey()) };
  await writeFile(approvalPath(id, action), `${JSON.stringify(stored, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

export async function consumeRunApproval(id: string, action: ApprovalAction, candidateId?: string): Promise<{ allowUnverified: boolean }> {
  const path = approvalPath(id, action);
  let stored: StoredApproval;
  try {
    stored = JSON.parse(await readFile(path, "utf8")) as StoredApproval;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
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
  if (Date.now() > Date.parse(payload.expiresAt)) throw new Error(`Run ${id} ${action} approval expired.`);
  if ((candidateId ?? undefined) !== (payload.candidateId ?? undefined)) {
    throw new Error(`Run ${id} approval does not authorize candidate ${candidateId ?? ""}.`);
  }
  await rm(path, { force: true });
  return { allowUnverified: payload.allowUnverified === true };
}

export function runDirectory(id: string): string {
  return join(stateRoot(), "runs", id);
}

export async function saveRun(record: RunRecord): Promise<void> {
  record.updatedAt = new Date().toISOString();
  const directory = runDirectory(record.id);
  await mkdir(directory, { recursive: true });
  const path = join(directory, "run.json");
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  await rename(temporary, path);
}

export async function loadRun(id: string): Promise<RunRecord> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid run id.");
  return JSON.parse(await readFile(join(runDirectory(id), "run.json"), "utf8")) as RunRecord;
}

export async function acquireRunLock(id: string, staleMinutes: number): Promise<() => Promise<void>> {
  const directory = runDirectory(id);
  await mkdir(directory, { recursive: true });
  const path = join(directory, "run.lock");
  try {
    const existing = await stat(path);
    if (Date.now() - existing.mtimeMs > staleMinutes * 60_000) {
      let ownerAlive = true;
      try {
        const owner = JSON.parse(await readFile(path, "utf8")) as { pid?: number };
        if (!owner.pid) ownerAlive = false;
        else process.kill(owner.pid, 0);
      } catch {
        ownerAlive = false;
      }
      if (!ownerAlive) await rm(path, { force: true });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const token = randomUUID();
  let handle;
  try {
    handle = await open(path, "wx");
    await handle.writeFile(JSON.stringify({ pid: process.pid, token, acquiredAt: new Date().toISOString() }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`Run ${id} is already active.`);
    throw error;
  } finally {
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
      const owner = JSON.parse(await readFile(path, "utf8")) as { token?: string };
      if (owner.token === token) await rm(path, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  };
}

export async function requestCancellation(id: string): Promise<RunRecord> {
  const record = await loadRun(id);
  if (record.status !== "executing") throw new Error(`Run ${id} is ${record.status}, not executing.`);
  record.cancelRequestedAt = new Date().toISOString();
  await saveRun(record);
  return record;
}

export async function assertNotCancelled(id: string): Promise<void> {
  const record = await loadRun(id);
  if (record.cancelRequestedAt) throw new Error(`Run ${id} was cancelled at ${record.cancelRequestedAt}.`);
}

export async function resumeFailedRun(id: string): Promise<RunRecord> {
  const record = await loadRun(id);
  if (record.status !== "failed") throw new Error(`Run ${id} is ${record.status}, not failed.`);
  record.status = "prepared";
  record.error = undefined;
  record.cancelRequestedAt = undefined;
  record.candidates = [];
  record.operationResults = undefined;
  record.operationVerification = undefined;
  await saveRun(record);
  return record;
}

export async function isCancellationRequested(id: string): Promise<boolean> {
  return Boolean((await loadRun(id)).cancelRequestedAt);
}