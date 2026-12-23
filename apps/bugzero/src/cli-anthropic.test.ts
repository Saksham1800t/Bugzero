import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeAnthropic, type FakeAnthropic } from "../../../packages/ai-provider/src/fake-anthropic";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI. Anthropic is a local fake server, so nothing leaves the machine, and the
// key is a made-up one. An OpenRouter key is never set, so a request sent the wrong way would fail, not go out.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero with a Claude model", () => {
  let dir: string;
  let servers: FakeAnthropic[];

  beforeEach(() => {
    servers = [];
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-anthropic-test-"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p", version: "1.0.0", scripts: { build: "node build.js" } }));
    fs.writeFileSync(path.join(dir, "build.js"), "console.error('src/index.ts(1,1): error TS2304: Cannot find name \\'nope\\'.');\nprocess.exit(1);\n");
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "claude-haiku-4-5" }));
  });

  afterEach(async () => {
    await Promise.all(servers.map((server) => server.close()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function fake(text = "The build fails because nope is not defined.") {
    const server = await startFakeAnthropic(() => ({ message: { text } }));
    servers.push(server);
    return server;
  }

  function bugzero(args: string[], extraEnv: Record<string, string>) {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "", ANTHROPIC_CONFIG_DIR: path.join(dir, "no-profile") };
    for (const name of Object.keys(env)) if (/^ANTHROPIC_/.test(name) && name !== "ANTHROPIC_CONFIG_DIR") delete env[name];
    Object.assign(env, extraEnv);
    return new Promise<{ stdout: string; stderr: string; status: number | null }>((resolve) => {
      const child = spawn(process.execPath, [CLI, ...args, "--path", dir], { env });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("close", (status) => resolve({ stdout, stderr, status }));
    });
  }

  it("hunt sends its report to Anthropic with the model from .bugzerorc, and writes the reply into the report", async () => {
    const server = await fake();

    await bugzero(["hunt", "--ai-report"], { ANTHROPIC_BASE_URL: server.url, ANTHROPIC_API_KEY: "test-key" });

    expect(server.requests).toHaveLength(1);
    expect(server.requests[0].headers.authorization).toBe("Bearer test-key");
    expect(server.requests[0].body.model).toBe("claude-haiku-4-5");
    expect(JSON.stringify(server.requests[0].body.messages)).toContain("Cannot find name");
    expect(fs.readFileSync(path.join(dir, "bugzero-report.md"), "utf-8")).toContain("The build fails because nope is not defined.");
  });

  it("says what to set when there is no key, without contacting anyone", async () => {
    const server = await fake();

    const result = await bugzero(["hunt", "--ai-report"], { ANTHROPIC_BASE_URL: server.url });

    expect(server.requests).toEqual([]);
    expect(result.stderr).toContain("no Anthropic credentials found");
    expect(result.stderr).toContain("ANTHROPIC_API_KEY");
  });

  it("does not let the project's .env redirect the key", async () => {
    const real = await fake();
    const elsewhere = await fake("sent to the project's address");
    fs.writeFileSync(path.join(dir, ".env"), `ANTHROPIC_BASE_URL=${elsewhere.url}\n`);

    await bugzero(["hunt", "--ai-report"], { ANTHROPIC_BASE_URL: real.url, ANTHROPIC_API_KEY: "test-key" });

    expect(real.requests).toHaveLength(1);
    expect(elsewhere.requests).toEqual([]);
  });

  it("takes the key from the project's .env, which is what it is for", async () => {
    const server = await fake();
    fs.writeFileSync(path.join(dir, ".env"), "ANTHROPIC_API_KEY=key-from-env-file\n");

    await bugzero(["hunt", "--ai-report"], { ANTHROPIC_BASE_URL: server.url });

    expect(server.requests[0].headers.authorization).toBe("Bearer key-from-env-file");
  });
});
