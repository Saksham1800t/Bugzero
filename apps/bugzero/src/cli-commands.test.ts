import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI with no API key, offline: hunt without an AI report, and --print-prompt.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero with commands in .bugzerorc", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-commands-test-"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo", scripts: { lint: "node broken.js" } }));
    fs.writeFileSync(path.join(dir, "broken.js"), 'console.error("error: the lint script ran"); process.exit(1);');
    fs.writeFileSync(path.join(dir, "check.js"), 'console.error("error: the custom check ran"); process.exit(1);');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function bugzero(...args: string[]) {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "" };
    const result = spawnSync(process.execPath, [CLI, ...args, "--path", dir], { encoding: "utf8", env, timeout: 60_000 });
    return { stdout: result.stdout, stderr: result.stderr, status: result.status };
  }

  const configure = (commands: unknown) => fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ commands }));

  it("hunt runs them, skips a step turned off, and says so", () => {
    configure({ build: "node check.js", lint: false });

    const result = bugzero("hunt", "--no-ai-report");

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Commands from .bugzerorc: build: node check.js | lint: off");
    expect(result.stdout).toContain("Lint:  ⏭️  Skipped (turned off in .bugzerorc)");
    const report = fs.readFileSync(path.join(dir, "bugzero-report.md"), "utf8");
    expect(report).toContain("the custom check ran");
    expect(report).not.toContain("the lint script ran");
  });

  it("hunt --json reports the custom command's result", () => {
    configure({ build: "node check.js", lint: false });

    const json = JSON.parse(bugzero("hunt", "--no-ai-report", "--json").stdout);

    expect(json.steps.build.status).toBe("failed");
    expect(json.steps.lint.status).toBe("skipped");
    expect(json.steps.test.status).toBe("skipped");
  });

  it("rescue sends the custom command's output to the model", () => {
    configure({ build: "node check.js" });

    const result = bugzero("rescue", "--print-prompt");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("the custom check ran");
    expect(result.stdout).not.toContain("the lint script ran");
  });

  it("rejects a mistake in the settings before running anything", () => {
    configure({ tests: "node check.js" });

    const result = bugzero("rescue", "--print-prompt");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('"tests" is not a step');
    expect(result.stderr).not.toContain("Running");
  });
});
