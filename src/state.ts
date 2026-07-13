import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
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
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  await rename(temporary, path);
}

export async function loadRun(id: string): Promise<RunRecord> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid run id.");
  return JSON.parse(await readFile(join(runDirectory(id), "run.json"), "utf8")) as RunRecord;
}