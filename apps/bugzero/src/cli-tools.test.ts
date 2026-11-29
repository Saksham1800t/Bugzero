import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI with no API key. --print-prompt shows what would be sent and sends nothing.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero rescue --tools", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-tools-test-"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo", scripts: { build: "node build.js" } }));
    fs.writeFileSync(path.join(dir, "build.js"), 'console.error("error: broken"); process.exit(1);');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function rescue(...args: string[]) {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "" };
    const result = spawnSync(process.execPath, [CLI, "rescue", "--path", dir, ...args], { encoding: "utf8", env, timeout: 60_000 });
    return { stdout: result.stdout, stderr: result.stderr, status: result.status };
  }

  const configure = (config: object) => fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify(config));

  it("is shown in the help, with the request limit", () => {
    const result = spawnSync(process.execPath, [CLI, "rescue", "--help"], { encoding: "utf8" });

    expect(result.stdout).toContain("--tools");
    expect(result.stdout).toContain("--no-tools");
    expect(result.stdout).toContain("--max-tool-requests <n>");
  });

  it("offers the model no tools by default", () => {
    const result = rescue("--print-prompt");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("error: broken");
    expect(result.stdout).not.toContain('"tool"');
  });

  it("offers them with --tools", () => {
    const result = rescue("--print-prompt", "--tools", "--max-tool-requests", "2");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('"tool": "read_file"');
    expect(result.stdout).toContain('"tool": "search"');
    expect(result.stdout).toContain("up to 2 requests");
    expect(result.stderr).toContain("Tools on");
  });

  it("reads tools from .bugzerorc, and --no-tools turns them off", () => {
    configure({ tools: true });

    expect(rescue("--print-prompt").stdout).toContain('"tool": "search"');
    expect(rescue("--print-prompt", "--no-tools").stdout).not.toContain('"tool"');
  });

  it.each(["abc", "0", "21"])("rejects --max-tool-requests %s before running anything", (value) => {
    const result = rescue("--tools", "--max-tool-requests", value);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("--max-tool-requests must be a whole number from 1 to 20");
    expect(result.stdout).not.toContain("Running validation pipeline");
  });
});
