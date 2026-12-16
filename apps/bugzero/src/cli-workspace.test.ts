import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI on a small monorepo. The commands that run are set in .bugzerorc, so no package
// manager is started, and nothing is sent to a model.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero --workspace", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-workspace-test-"));
    write("package.json", JSON.stringify({ name: "mono", private: true }));
    write("pnpm-workspace.yaml", "packages:\n  - 'packages/*'\n");
    write("pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
    write("ROOT_ONLY.txt", "ROOT-FILE-CONTENT");
    // Package a fails its build, with an error that names one of its own files.
    write("packages/a/package.json", JSON.stringify({ name: "@acme/a" }));
    write("packages/a/build.js", "console.error('src/broken.ts(1,1): error TS2304: Cannot find name nope.');\nprocess.exit(1);\n");
    write("packages/a/src/broken.ts", "export const a = 'A-PACKAGE-FILE-CONTENT';\n");
    // Package b passes, and has a file of its own too.
    write("packages/b/package.json", JSON.stringify({ name: "@acme/b" }));
    write("packages/b/build.js", "process.exit(0);\n");
    write("packages/b/src/other.ts", "export const b = 'B-PACKAGE-FILE-CONTENT';\n");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function write(relative: string, text: string) {
    const file = path.join(root, ...relative.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const rootSettings = { model: "ollama/never-called", commands: { build: "node build.js", lint: false, test: false } };

  function bugzero(args: string[]) {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "" };
    const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env, timeout: 60_000, cwd: root });
    return { stdout: result.stdout, stderr: result.stderr, status: result.status };
  }

  it("is offered by hunt and rescue", () => {
    for (const command of ["hunt", "rescue"]) {
      expect(bugzero([command, "--help"]).stdout).toContain("--workspace <package>");
    }
  });

  it("hunt checks the package, with the monorepo's settings and package manager, and reports in the package", () => {
    write(".bugzerorc", JSON.stringify(rootSettings));

    const result = bugzero(["hunt", "--workspace", "@acme/a", "--no-ai-report"]);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Workspace:   @acme/a (packages/a)");
    expect(result.stdout).toContain("Settings:    the monorepo's .bugzerorc");
    expect(result.stdout).toContain("Package manager: pnpm");
    expect(result.stdout).toContain("Build: ❌ Failed");
    expect(fs.readFileSync(path.join(root, "packages", "a", "bugzero-report.md"), "utf8")).toContain("Cannot find name nope");
    expect(fs.existsSync(path.join(root, "bugzero-report.md"))).toBe(false);
  });

  it("finds the package by its folder too, and checks the package that passes", () => {
    write(".bugzerorc", JSON.stringify(rootSettings));

    const result = bugzero(["hunt", "--workspace", "packages/b", "--no-ai-report"]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Build: ✅ Passed");
  });

  it("uses the package's own .bugzerorc instead of the root's when it has one", () => {
    write(".bugzerorc", JSON.stringify({ ...rootSettings, commands: { build: "node does-not-exist.js", lint: false, test: false } }));
    write("packages/b/.bugzerorc", JSON.stringify({ commands: { build: "node build.js", lint: false, test: false } }));

    const result = bugzero(["hunt", "--workspace", "@acme/b", "--no-ai-report"]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Settings:    the package's own .bugzerorc");
  });

  it("rescue --print-prompt shows the package's error and files only, never another package's or the root's", () => {
    write(".bugzerorc", JSON.stringify(rootSettings));

    const result = bugzero(["rescue", "--workspace", "@acme/a", "--print-prompt"]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Cannot find name nope");
    expect(result.stdout).toContain("A-PACKAGE-FILE-CONTENT");
    expect(result.stdout).not.toContain("B-PACKAGE-FILE-CONTENT");
    expect(result.stdout).not.toContain("ROOT-FILE-CONTENT");
    expect(result.stderr).toContain("Workspace:   @acme/a (packages/a)");
  });

  it("does not use the root's settings for --path alone, as before", () => {
    write(".bugzerorc", JSON.stringify(rootSettings));

    const result = bugzero(["hunt", "--path", "packages/a", "--no-ai-report"]);

    expect(result.stdout).not.toContain("Workspace:");
    expect(result.stdout).not.toContain("Settings:");
    expect(result.stdout).toContain("Build: ⏭️  Skipped (no script)");
  });

  it("names the packages when none matches, before anything runs", () => {
    write(".bugzerorc", JSON.stringify(rootSettings));

    const result = bugzero(["hunt", "--workspace", "nope", "--no-ai-report"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('No package named or in the folder "nope"');
    expect(result.stderr).toContain("@acme/a (packages/a)");
    expect(result.stderr).toContain("@acme/b (packages/b)");
    expect(result.stdout).not.toContain("Analyzing");
  });

  it("says so when the folder is not a monorepo", () => {
    const lone = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-lone-"));
    try {
      fs.writeFileSync(path.join(lone, "package.json"), JSON.stringify({ name: "solo" }));

      const result = bugzero(["rescue", "--path", lone, "--workspace", "x", "--print-prompt"]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("declares no workspaces");
    } finally {
      fs.rmSync(lone, { recursive: true, force: true });
    }
  });

  it("puts the package's folder in the --json result", () => {
    write(".bugzerorc", JSON.stringify(rootSettings));

    const result = bugzero(["hunt", "--workspace", "@acme/b", "--no-ai-report", "--json"]);

    // The CLI reports the folder it was started in, which macOS names /private/var/... for what the temp folder calls /var/...
    expect(fs.realpathSync.native(JSON.parse(result.stdout).path)).toBe(fs.realpathSync.native(path.join(root, "packages", "b")));
  });
});
