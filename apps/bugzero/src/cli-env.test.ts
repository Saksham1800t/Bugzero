import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI. --print-prompt shows what would be sent and sends nothing.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("network settings in a project's .env", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-env-test-"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p", version: "1.0.0", scripts: { build: "node build.js" } }));
    // The build prints what it was given, so the logs show what BugZero loaded.
    fs.writeFileSync(
      path.join(dir, "build.js"),
      "console.error(`proxy=${process.env.HTTPS_PROXY} tls=${process.env.NODE_TLS_REJECT_UNAUTHORIZED} own=${process.env.BUGZERO_CLI_ENV_TEST}`);\nprocess.exit(1);\n"
    );
    fs.writeFileSync(path.join(dir, ".env"), "HTTPS_PROXY=http://127.0.0.1:9\nNODE_TLS_REJECT_UNAUTHORIZED=0\nBUGZERO_CLI_ENV_TEST=loaded\n");
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("are ignored with a warning, while the rest of the file still loads", () => {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "" };
    for (const name of Object.keys(env)) if (/proxy|node_tls/i.test(name)) delete env[name];

    const result = spawnSync(process.execPath, [CLI, "rescue", "--print-prompt", "--path", dir], { encoding: "utf8", env, timeout: 60_000 });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("proxy=undefined tls=undefined own=loaded");
    expect(result.stderr).toContain("Ignoring HTTPS_PROXY from");
    expect(result.stderr).toContain("Ignoring NODE_TLS_REJECT_UNAUTHORIZED from");
  });
});
