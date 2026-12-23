import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeGemini, type FakeGemini } from "../../../packages/ai-provider/src/fake-gemini";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI. Gemini is a local fake server, so nothing leaves the machine, and the
// key is a made-up one. An OpenRouter key is never set, so a request sent the wrong way would fail, not go out.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero with a Gemini model", () => {
  let dir: string;
  let servers: FakeGemini[];

  beforeEach(() => {
    servers = [];
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-gemini-test-"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p", version: "1.0.0", scripts: { build: "node build.js" } }));
    fs.writeFileSync(path.join(dir, "build.js"), "console.error('src/index.ts(1,1): error TS2304: Cannot find name \\'nope\\'.');\nprocess.exit(1);\n");
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "gemini-2.5-flash" }));
  });

  afterEach(async () => {
    await Promise.all(servers.map((server) => server.close()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function fake(text = "The build fails because nope is not defined.") {
    const server = await startFakeGemini(() => ({ text }));
    servers.push(server);
    return server;
  }

  function bugzero(args: string[], extraEnv: Record<string, string>) {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "" };
    for (const name of Object.keys(env)) if (/^(?:GEMINI|GOOGLE)_/.test(name)) delete env[name];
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

  it("hunt sends its report to Gemini with the model from .bugzerorc, and writes the reply into the report", async () => {
    const server = await fake();

    await bugzero(["hunt", "--ai-report"], { GEMINI_BASE_URL: server.url, GEMINI_API_KEY: "test-key" });

    expect(server.requests).toHaveLength(1);
    expect(server.requests[0].headers["x-goog-api-key"]).toBe("test-key");
    expect(server.requests[0].url).toBe("/v1beta/models/gemini-2.5-flash:generateContent");
        expect(JSON.stringify(server.requests[0].body.contents)).toContain("Cannot find name");
    expect(fs.readFileSync(path.join(dir, "bugzero-report.md"), "utf-8")).toContain("The build fails because nope is not defined.");
  });

  it("says what to set when there is no key, without contacting anyone", async () => {
    const server = await fake();

    const result = await bugzero(["hunt", "--ai-report"], { GEMINI_BASE_URL: server.url });

    expect(server.requests).toEqual([]);
    expect(result.stderr).toContain("GEMINI_API_KEY environment variable is not set");
    expect(result.stderr).toContain("GEMINI_API_KEY");
  });

  it("does not let the project's .env redirect the key", async () => {
    const real = await fake();
    const elsewhere = await fake("sent to the project's address");
    fs.writeFileSync(path.join(dir, ".env"), `GEMINI_BASE_URL=${elsewhere.url}\n`);

    await bugzero(["hunt", "--ai-report"], { GEMINI_BASE_URL: real.url, GEMINI_API_KEY: "test-key" });

    expect(real.requests).toHaveLength(1);
    expect(elsewhere.requests).toEqual([]);
  });

  it("takes the key from the project's .env, which is what it is for", async () => {
    const server = await fake();
    fs.writeFileSync(path.join(dir, ".env"), "GEMINI_API_KEY=key-from-env-file\n");

    await bugzero(["hunt", "--ai-report"], { GEMINI_BASE_URL: server.url });

    expect(server.requests[0].headers["x-goog-api-key"]).toBe("key-from-env-file");
  });

  it("accepts GOOGLE_API_KEY when GEMINI_API_KEY is not set", async () => {
    const server = await fake();

    await bugzero(["hunt", "--ai-report"], { GEMINI_BASE_URL: server.url, GOOGLE_API_KEY: "google-key" });

    expect(server.requests[0].headers["x-goog-api-key"]).toBe("google-key");
  });
});
