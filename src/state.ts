import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RunRecord } from "./types.js";

export function stateRoot(): string {
  return process.env.AGENCY_ORCHESTRATOR_HOME ?? join(homedir(), ".agency", "orchestrator");
}

export function createRunIdentity(): { id: string; approvalPhrase: string; approvalHash: string } {
  const id = randomUUID();
  const approvalPhrase = `APPROVE ${id}`;
  return { id, approvalPhrase, approvalHash: hashApproval(approvalPhrase) };
}

function hashApproval(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function approvalMatches(record: RunRecord, phrase: string): boolean {
  if (Date.now() > Date.parse(record.approvalExpiresAt)) return false;
  const expected = Buffer.from(record.approvalHash, "hex");
  const actual = Buffer.from(hashApproval(phrase), "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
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

export async function resumeFailedRun(id: string, approvalTtlMinutes: number): Promise<{ record: RunRecord; approvalPhrase: string }> {
  const record = await loadRun(id);
  if (record.status !== "failed") throw new Error(`Run ${id} is ${record.status}, not failed.`);
  const identity = createRunIdentity();
  record.status = "prepared";
  record.error = undefined;
  record.cancelRequestedAt = undefined;
  record.approvalHash = identity.approvalHash;
  record.approvalExpiresAt = new Date(Date.now() + approvalTtlMinutes * 60_000).toISOString();
  record.candidates = [];
  record.operationResults = undefined;
  record.operationVerification = undefined;
  await saveRun(record);
  return { record, approvalPhrase: identity.approvalPhrase };
}

export async function isCancellationRequested(id: string): Promise<boolean> {
  return Boolean((await loadRun(id)).cancelRequestedAt);
}