import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isExecutable, repositoryPath, repositoryRoot } from "./repository";

describe("the repository a fix is committed to", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-repository-test-")));
    fs.mkdirSync(path.join(dir, "web", "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "web", "src", "a.ts"), "a\n");
    fs.writeFileSync(path.join(dir, "web", "src", "[b].ts"), "b\n");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });

  it("is found from a folder inside it, and names files from its root", () => {
    git("init", "--quiet");
    const root = repositoryRoot(path.join(dir, "web"));

    expect(root).toBe(dir);
    expect(repositoryPath(root, path.join(dir, "web"), "src/a.ts")).toBe("web/src/a.ts");
  });

  it("is the job's workspace when there is no .git folder", () => {
    vi.stubEnv("GITHUB_WORKSPACE", dir);

    expect(repositoryRoot(path.join(dir, "web"))).toBe(dir);
  });

  it("is the project's own folder when there is no .git and it is not in the workspace", () => {
    vi.stubEnv("GITHUB_WORKSPACE", path.join(dir, "web", "src"));

    expect(repositoryRoot(path.join(dir, "web"))).toBe(path.join(dir, "web"));
  });

  it("refuses a file outside it", () => {
    fs.writeFileSync(path.join(dir, "outside.ts"), "x\n");
    expect(() => repositoryPath(path.join(dir, "web"), dir, "outside.ts")).toThrow(/outside the repository/);
  });

  it("asks git whether a file is executable, taking the name literally", () => {
    git("init", "--quiet");
    git("add", ".");
    expect(isExecutable(dir, "web/src/a.ts")).toBe(false);

    git("update-index", "--chmod=+x", "web/src/[b].ts");

    expect(isExecutable(dir, "web/src/[b].ts")).toBe(true);
    expect(isExecutable(dir, "web/src/a.ts")).toBe(false);
  });

  it.skipIf(process.platform === "win32")("looks at the file itself when git does not have it", () => {
    fs.chmodSync(path.join(dir, "web", "src", "a.ts"), 0o755);

    expect(isExecutable(dir, "web/src/a.ts")).toBe(true);
  });
});
