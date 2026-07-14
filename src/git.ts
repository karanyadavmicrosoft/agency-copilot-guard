import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { GuardReport, PatchMetrics } from "./types.js";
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
    const [added, deleted, ...pathParts] = line.split("\t");
    total.filesChanged += 1;
    if (added !== "-") total.linesAdded += Number(added ?? 0);
    if (deleted !== "-") total.linesDeleted += Number(deleted ?? 0);
    const path = pathParts.join("\t");
    if (path) total.changedFiles.push(path.replaceAll("\\", "/"));
    return total;
  }, { filesChanged: 0, linesAdded: 0, linesDeleted: 0, changedFiles: [] });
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

function splitNull(value: string): string[] {
  return value.split("\0").filter(Boolean).map((path) => path.replaceAll("\\", "/"));
}

async function changedPaths(worktree: string): Promise<{ tracked: string[]; untracked: string[] }> {
  return {
    tracked: splitNull(await gitRaw(worktree, ["diff", "--name-only", "-z", "HEAD"])),
    untracked: splitNull(await gitRaw(worktree, ["ls-files", "--others", "--exclude-standard", "-z"])),
  };
}

function isAllowed(path: string, allowed: string[]): boolean {
  const normalized = path.replaceAll("\\", "/");
  return allowed.some((item) => {
    const candidate = item.replaceAll("\\", "/").replace(/^\.\//, "");
    return normalized === candidate || (candidate.endsWith("/") && normalized.startsWith(candidate));
  });
}

function safeWorktreePath(worktree: string, relative: string): string {
  const root = resolve(worktree);
  const path = resolve(worktree, relative);
  if (path !== root && !path.startsWith(`${root}${sep}`)) throw new Error(`Changed path escapes worktree: ${relative}`);
  return path;
}

async function gitDiffCheck(worktree: string): Promise<{ exitCode: number | null; output: string }> {
  const result = await runProcess({ executable: "git", args: ["diff", "HEAD", "--check"], cwd: worktree, timeoutMs: 30_000 });
  return { exitCode: result.exitCode, output: `${result.stdout}${result.stderr}`.trim() };
}

export async function enforcePatchGuards(worktree: string, allowedFiles: string[]): Promise<GuardReport> {
  const revertedOutOfScopeFiles: string[] = [];
  if (allowedFiles.length > 0) {
    const changed = await changedPaths(worktree);
    const trackedOutOfScope = changed.tracked.filter((path) => !isAllowed(path, allowedFiles));
    const untrackedOutOfScope = changed.untracked.filter((path) => !isAllowed(path, allowedFiles));
    for (const path of trackedOutOfScope) {
      await git(worktree, ["restore", "--source=HEAD", "--staged", "--worktree", "--", path]);
      revertedOutOfScopeFiles.push(path);
    }
    for (const path of untrackedOutOfScope) {
      await rm(safeWorktreePath(worktree, path), { recursive: true, force: true });
      revertedOutOfScopeFiles.push(path);
    }
  }

  const before = await gitDiffCheck(worktree);
  const hygieneFixedFiles: string[] = [];
  if (before.exitCode !== 0) {
    const issues = before.output.split(/\r?\n/).map((line) => {
      const match = line.match(/^(.+?):(\d+):\s*(.+)$/);
      return match ? { path: match[1]!, line: Number(match[2]), message: match[3]! } : undefined;
    }).filter((issue): issue is { path: string; line: number; message: string } => Boolean(issue));
    const affected = [...new Set(issues.map((issue) => issue.path))];
    const changed = await changedPaths(worktree);
    const changedSet = new Set([...changed.tracked, ...changed.untracked]);
    for (const path of affected.filter((item) => changedSet.has(item.replaceAll("\\", "/")))) {
      const absolute = safeWorktreePath(worktree, path);
      try {
        const content = await readFile(absolute);
        if (content.includes(0)) continue;
        const text = content.toString("utf8");
        const newline = text.includes("\r\n") ? "\r\n" : "\n";
        const lines = text.split(/\r?\n/);
        let normalized = text;
        for (const issue of issues.filter((item) => item.path === path)) {
          if (/new blank line at EOF/i.test(issue.message)) {
            normalized = `${normalized.replace(/(?:\r?\n)+$/, "")}\n`;
          } else if (/trailing whitespace/i.test(issue.message)) {
            const currentLines = normalized.split(/\r?\n/);
            const index = issue.line - 1;
            if (currentLines[index] !== undefined) currentLines[index] = currentLines[index].replace(/[ \t]+$/, "");
            normalized = currentLines.join(newline);
          }
        }
        if (normalized !== text) {
          await writeFile(absolute, normalized, "utf8");
          hygieneFixedFiles.push(path.replaceAll("\\", "/"));
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  }
  const after = await gitDiffCheck(worktree);
  return {
    revertedOutOfScopeFiles: [...new Set(revertedOutOfScopeFiles)].sort(),
    hygieneIssuesBefore: before.exitCode !== 0 && before.output ? before.output.split(/\r?\n/) : [],
    hygieneFixedFiles: [...new Set(hygieneFixedFiles)].sort(),
    hygieneIssuesAfter: after.exitCode !== 0 && after.output ? after.output.split(/\r?\n/) : [],
  };
}