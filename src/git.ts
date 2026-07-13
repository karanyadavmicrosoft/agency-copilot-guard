import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PatchMetrics } from "./types.js";
import { runProcess } from "./process.js";

export interface RepositoryState {
  root: string;
  head: string;
  branch: string;
}

async function git(cwd: string, args: string[], timeoutMs = 30_000): Promise<string> {
  const result = await runProcess({ executable: "git", args, cwd, timeoutMs });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

async function gitRaw(cwd: string, args: string[], timeoutMs = 30_000): Promise<string> {
  const result = await runProcess({ executable: "git", args, cwd, timeoutMs });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}

export async function inspectRepository(path: string, requireClean = true): Promise<RepositoryState> {
  const root = await git(path, ["rev-parse", "--show-toplevel"]);
  const head = await git(root, ["rev-parse", "HEAD"]);
  const branch = await git(root, ["branch", "--show-current"]);
  if (requireClean) {
    const status = await git(root, ["status", "--porcelain=v1", "--untracked-files=all"]);
    if (status) throw new Error("Repository must be clean before orchestration; commit or stash existing changes first.");
  }
  return { root, head, branch };
}

export async function createWorktree(repository: RepositoryState, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await git(repository.root, ["worktree", "add", "--detach", path, repository.head], 60_000);
}

export async function capturePatch(worktree: string, patchPath: string): Promise<{ patch: string; summary: string; metrics: PatchMetrics }> {
  await git(worktree, ["add", "-A"]);
  const patch = await gitRaw(worktree, ["diff", "--cached", "--binary", "HEAD"]);
  const summary = await git(worktree, ["diff", "--cached", "--stat", "HEAD"]);
  const numstat = await git(worktree, ["diff", "--cached", "--numstat", "HEAD"]);
  const metrics = numstat.split(/\r?\n/).filter(Boolean).reduce<PatchMetrics>((total, line) => {
    const [added, deleted] = line.split("\t");
    total.filesChanged += 1;
    if (added !== "-") total.linesAdded += Number(added ?? 0);
    if (deleted !== "-") total.linesDeleted += Number(deleted ?? 0);
    return total;
  }, { filesChanged: 0, linesAdded: 0, linesDeleted: 0 });
  await mkdir(dirname(patchPath), { recursive: true });
  const { writeFile } = await import("node:fs/promises");
  await writeFile(patchPath, patch, "utf8");
  return { patch, summary, metrics };
}

export async function applyPatch(repository: RepositoryState, patchPath: string): Promise<void> {
  const currentHead = await git(repository.root, ["rev-parse", "HEAD"]);
  if (currentHead !== repository.head) throw new Error("Repository HEAD changed since the run was prepared; refusing to apply a stale patch.");
  const status = await git(repository.root, ["status", "--porcelain=v1", "--untracked-files=all"]);
  if (status) throw new Error("Repository is no longer clean; refusing to apply over user changes.");
  await git(repository.root, ["apply", "--3way", patchPath], 60_000);
}

export async function removeWorktree(repositoryRoot: string, path: string): Promise<void> {
  try {
    await git(repositoryRoot, ["worktree", "remove", "--force", path], 60_000);
  } finally {
    await rm(path, { recursive: true, force: true });
    await git(repositoryRoot, ["worktree", "prune"]);
  }
}

export function candidateWorktreePath(stateRoot: string, runId: string, candidateId: string): string {
  return join(stateRoot, "worktrees", runId, candidateId);
}