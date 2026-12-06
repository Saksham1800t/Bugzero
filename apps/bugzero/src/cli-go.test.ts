import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI with no API key. A stand-in for the go tool keeps them free of any real Go.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero in a Go project", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-go-test-"));
    write("go.mod", "module example.com/hello\n\ngo 1.22\n");
    write("main.go", "package main\n\nfunc main() {\n\tgreet()\n}\n");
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

  const fakeGoBuild = `node -e "console.error('# example.com/hello'); console.error('./main.go:4:2: undefined: greet'); process.exit(1)"`;
  const configure = () => write(".bugzerorc", JSON.stringify({ commands: { build: fakeGoBuild, test: false } }));

  it("is reported as go, with no package manager", () => {
    configure();

    const json = JSON.parse(bugzero("hunt", "--no-ai-report", "--json").stdout);

    expect(json.framework).toBe("go");
    expect(json.packageManager).toBe("none");
    expect(json.steps.build.status).toBe("failed");
  });

  it("rescue counts the compiler error and shows the model the file it names", () => {
    configure();

    const result = bugzero("rescue", "--print-prompt");

    expect(result.status).toBe(0);
    expect(result.stderr).toContain("Detected 1 error(s) (type: go)");
    expect(result.stdout).toContain("greet()");
  });
});
