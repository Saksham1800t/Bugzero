import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI with no API key. Everything here stops, or works, without the network.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");
const BROKEN = '{ "protect": ["config/prod.json"], }';

describe.skipIf(!fs.existsSync(CLI))("bugzero with a .bugzerorc that is not valid JSON", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-broken-config-test-"));
    write("package.json", JSON.stringify({ name: "demo", scripts: { build: "node build.js" } }));
    write("build.js", 'require("fs").writeFileSync("ran.txt", "yes");');
    write(".bugzerorc", BROKEN);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(name: string, content: string) {
    fs.writeFileSync(path.join(dir, name), content);
  }
  const read = (name: string) => fs.readFileSync(path.join(dir, name), "utf8");
  const exists = (name: string) => fs.existsSync(path.join(dir, name));

  function bugzero(...args: string[]) {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "" };
    const result = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8", env, input: "", timeout: 60_000 });
    return { stdout: result.stdout, stderr: result.stderr, status: result.status };
  }

  it.each([
    ["hunt", "--no-ai-report"],
    ["rescue", "--dry-run"],
    ["rescue", "--print-prompt"],
  ])("%s %s stops and says why, without running anything", (command, option) => {
    const result = bugzero(command, option);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(".bugzerorc is not valid JSON");
    expect(exists("ran.txt")).toBe(false);
    expect(exists("bugzero-report.md")).toBe(false);
  });

  it("puts the reason in the --json result", () => {
    const json = JSON.parse(bugzero("hunt", "--no-ai-report", "--json").stdout);

    expect(json.success).toBe(false);
    expect(json.error).toContain("is not valid JSON");
  });

  it("vibe stops before contacting anything, and leaves the file as it was", () => {
    const result = bugzero("vibe");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is not valid JSON");
    expect(result.stdout).not.toContain("Fetching");
    expect(read(".bugzerorc")).toBe(BROKEN);
  });

  it("undo warns, and still puts your files back", () => {
    write("a.txt", "fixed");
    write("a.txt.opspilot.bak", "original");

    const result = bugzero("undo");

    expect(result.status).toBe(0);
    expect(result.stderr).toContain("is not valid JSON");
    expect(result.stderr).toContain("built-in protection rules");
    expect(read("a.txt")).toBe("original");
  });

  it("undo still refuses what the built-in rules protect", () => {
    write(".env", "KEY=current");
    write(".env.opspilot.bak", "KEY=planted");

    bugzero("undo");

    expect(read(".env")).toBe("KEY=current");
  });
});
