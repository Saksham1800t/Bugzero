import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI with no API key, offline: hunt without an AI report, and --print-prompt.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero in a folder with no package.json", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-other-project-test-"));
    write("check.py", 'import sys\nprint("check.py failed: app/main.py line 3", file=sys.stderr)\nsys.exit(1)\n');
    write("app/main.py", "def main():\n    return undefined_name\n");
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(name: string, content: string) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }

  function bugzero(...args: string[]) {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "" };
    const result = spawnSync(process.execPath, [CLI, ...args, "--path", dir], { encoding: "utf8", env, timeout: 60_000 });
    return { stdout: result.stdout, stderr: result.stderr, status: result.status };
  }

  const configure = (commands: unknown) => write(".bugzerorc", JSON.stringify({ commands }));
  // Any program that fails will do; node is the one every machine running these tests has.
  const failing = `node -e "console.error('check failed: app/main.py line 3'); process.exit(1)"`;

  it("is refused without commands, with both ways forward", () => {
    const result = bugzero("hunt", "--no-ai-report");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("No package.json found");
    expect(result.stderr).toContain("Node.js project");
    expect(result.stderr).toContain('"commands" in .bugzerorc');
  });

  it("hunt checks it once a command is set, and names what is not a Node project", () => {
    configure({ build: failing });

    const result = bugzero("hunt", "--no-ai-report");

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Package manager: none");
    expect(result.stdout).toContain("Build: ❌ Failed");
    expect(result.stdout).toContain("Lint:  ⏭️  Skipped (no command set)");
    expect(fs.readFileSync(path.join(dir, "bugzero-report.md"), "utf8")).toContain("check failed: app/main.py");
  });

  it("hunt --json says there is no package manager", () => {
    configure({ build: failing });

    const json = JSON.parse(bugzero("hunt", "--no-ai-report", "--json").stdout);

    expect(json.packageManager).toBe("none");
    expect(json.steps.build.status).toBe("failed");
    expect(json.steps.lint.status).toBe("skipped");
  });

  it("hunt passes when the commands pass", () => {
    configure({ build: 'node -e "process.exit(0)"' });

    expect(bugzero("hunt", "--no-ai-report").status).toBe(0);
  });

  it("rescue shows the model the source file that the error names, whatever its language", () => {
    configure({ build: failing });

    const result = bugzero("rescue", "--print-prompt");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("check failed: app/main.py line 3");
    expect(result.stdout).toContain("return undefined_name");
  });
});
