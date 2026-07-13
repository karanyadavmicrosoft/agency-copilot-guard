import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyPatch, capturePatch, createWorktree, inspectRepository, removeWorktree } from "../src/git.js";
import { runProcess } from "../src/process.js";

describe("Git isolation", () => {
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  });

  it("captures new and modified files in an isolated worktree and applies only on request", async () => {
    const root = await mkdtemp(join(tmpdir(), "agency-orchestrator-git-"));
    roots.push(root);
    await runProcess({ executable: "git", args: ["init", "-b", "main"], cwd: root, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["config", "user.email", "test@example.invalid"], cwd: root, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["config", "user.name", "Test"], cwd: root, timeoutMs: 10_000 });
    await writeFile(join(root, "existing.txt"), "before\n");
    await runProcess({ executable: "git", args: ["add", "."], cwd: root, timeoutMs: 10_000 });
    await runProcess({ executable: "git", args: ["commit", "-m", "fixture"], cwd: root, timeoutMs: 10_000 });

    const repository = await inspectRepository(root);
    const worktree = join(root, "..", `${root.split(/[\\/]/).pop()}-worktree`);
    const stateRoot = await mkdtemp(join(tmpdir(), "agency-orchestrator-state-"));
    roots.push(stateRoot);
    roots.push(worktree);
    await createWorktree(repository, worktree);
    await writeFile(join(worktree, "existing.txt"), "after\n");
    await writeFile(join(worktree, "new.txt"), "new\n");
    const patchPath = join(stateRoot, "candidate.patch");
    const captured = await capturePatch(worktree, patchPath);

    expect(captured.patch).toContain("new.txt");
    expect(captured.metrics).toEqual({ filesChanged: 2, linesAdded: 2, linesDeleted: 1 });
    expect(await readFile(join(root, "existing.txt"), "utf8")).toBe("before\n");
    await removeWorktree(root, worktree);
    roots.pop();
    await applyPatch(repository, patchPath);
    expect((await readFile(join(root, "existing.txt"), "utf8")).trim()).toBe("after");
    expect((await readFile(join(root, "new.txt"), "utf8")).trim()).toBe("new");
  });
});