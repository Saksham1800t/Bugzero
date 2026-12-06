import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI with no API key. A stand-in for cargo keeps them free of any real Rust.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero in a Rust project", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-rust-test-"));
    write("Cargo.toml", '[package]\nname = "hello"\nversion = "0.1.0"\n');
    write("src/main.rs", "fn main() {\n    println!(\"{}\", x);\n}\n");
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

  const fakeCargoCheck = `node -e "console.error('error[E0425]: cannot find value x in this scope'); console.error(' --> src/main.rs:2:20'); process.exit(1)"`;
  const configure = () => write(".bugzerorc", JSON.stringify({ commands: { build: fakeCargoCheck, test: false } }));

  it("is reported as rust, with no package manager", () => {
    configure();

    const json = JSON.parse(bugzero("hunt", "--no-ai-report", "--json").stdout);

    expect(json.framework).toBe("rust");
    expect(json.packageManager).toBe("none");
    expect(json.steps.build.status).toBe("failed");
  });

  it("rescue counts the compiler error and shows the model the file it names", () => {
    configure();

    const result = bugzero("rescue", "--print-prompt");

    expect(result.status).toBe(0);
    expect(result.stderr).toContain("Detected 1 error(s) (type: rust)");
    expect(result.stdout).toContain("println!");
  });
});
