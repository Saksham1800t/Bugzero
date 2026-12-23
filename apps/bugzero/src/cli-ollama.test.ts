import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeChat, type FakeChat } from "../../../packages/ai-provider/src/fake-chat";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI. Ollama is a local fake server, so nothing leaves the machine.
// An OpenRouter key is never set, so a request sent the wrong way would fail, not go out.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero with an Ollama model", () => {
  let dir: string;
  let servers: FakeChat[];

  beforeEach(() => {
    servers = [];
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-ollama-test-"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p", version: "1.0.0", scripts: { build: "node build.js" } }));
    fs.writeFileSync(path.join(dir, "build.js"), "console.error('src/index.ts(1,1): error TS2304: Cannot find name \\'nope\\'.');\nprocess.exit(1);\n");
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "ollama/qwen2.5-coder:7b" }));
  });

  afterEach(async () => {
    await Promise.all(servers.map((server) => server.close()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function fake(text = "The build fails because nope is not defined.") {
    const server = await startFakeChat(() => ({ text }));
    servers.push(server);
    return server;
  }

  function bugzero(args: string[], extraEnv: Record<string, string>) {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "" };
    for (const name of Object.keys(env)) if (/^(?:OLLAMA|OPENAI)_/.test(name)) delete env[name];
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

  it("hunt sends its report to Ollama on this machine, as the model Ollama knows, and writes the reply into the report", async () => {
    const server = await fake();

    await bugzero(["hunt", "--ai-report"], { OLLAMA_HOST: server.url });

    expect(server.requests).toHaveLength(1);
    expect(server.requests[0].url).toBe("/v1/chat/completions");
    expect(server.requests[0].body.model).toBe("qwen2.5-coder:7b");
    expect(JSON.stringify(server.requests[0].body.messages)).toContain("Cannot find name");
    expect(fs.readFileSync(path.join(dir, "bugzero-report.md"), "utf-8")).toContain("The build fails because nope is not defined.");
  });

  it("sends no key to it, even with other services' keys set", async () => {
    const server = await fake();

    await bugzero(["hunt", "--ai-report"], { OLLAMA_HOST: server.url, OPENROUTER_API_KEY: "must-not-be-sent", OPENAI_API_KEY: "must-not-be-sent" });

    expect(server.requests).toHaveLength(1);
    expect(server.requests[0].headers.authorization).toBeUndefined();
    expect(JSON.stringify(server.requests[0])).not.toContain("must-not-be-sent");
  });

  it("says where it looked, and how to start Ollama, when nothing is listening", async () => {
    const gone = await fake();
    const address = gone.url;
    await gone.close();

    const result = await bugzero(["hunt", "--ai-report"], { OLLAMA_HOST: address });

    expect(result.stderr).toContain(`Could not reach Ollama at ${address}`);
    expect(result.stderr).toContain("ollama serve");
  });

  it("does not let the project's .env send the prompt to another machine", async () => {
    const real = await fake();
    const elsewhere = await fake("sent to the project's address");
    fs.writeFileSync(path.join(dir, ".env"), `OLLAMA_HOST=${elsewhere.url}\n`);

    await bugzero(["hunt", "--ai-report"], { OLLAMA_HOST: real.url });

    expect(real.requests).toHaveLength(1);
    expect(elsewhere.requests).toEqual([]);
  });
});
