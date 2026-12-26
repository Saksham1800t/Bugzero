import { spawn, spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeChat, type FakeChat, type FakeChatRequest } from "../../../packages/ai-provider/src/fake-chat";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI. Both models are Ollama models on a local fake server, so nothing leaves the
// machine and no key is needed. The fake answers the triage request (the small model) and the fix request apart.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero rescue with a triage model", () => {
  let dir: string;
  let server: FakeChat;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-triage-test-"));
    fs.mkdirSync(path.join(dir, "src"));
    for (const name of ["a", "b", "c"]) fs.writeFileSync(path.join(dir, "src", `${name}.ts`), `export const ${name} = "CONTENT_OF_${name.toUpperCase()}";\n`);
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p", version: "1.0.0", scripts: { build: "node build.js" } }));
    fs.writeFileSync(
      path.join(dir, "build.js"),
      "console.error('src/a.ts(1,1): error TS1\\nsrc/b.ts(1,1): error TS2\\nsrc/c.ts(1,1): error TS3');\nprocess.exit(1);\n"
    );
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "ollama/big-model" }));
    server = await startFakeChat((request: FakeChatRequest) => ({
      text: request.body.model === "small-model" ? '{"files": ["src/a.ts"]}' : "I cannot tell.",
    }));
  });

  afterEach(async () => {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function bugzero(args: string[]) {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "", OLLAMA_HOST: server.url };
    return new Promise<{ stdout: string; stderr: string; status: number | null }>((resolve) => {
      const child = spawn(process.execPath, [CLI, "rescue", ...args, "--path", dir], { env });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("close", (status) => resolve({ stdout, stderr, status }));
    });
  }

  const promptOf = (request: FakeChatRequest) => JSON.stringify(request.body.messages);

  it("is shown in the help", () => {
    const result = spawnSync(process.execPath, [CLI, "rescue", "--help"], { encoding: "utf8" });

    expect(result.stdout).toContain("--triage-model <model>");
  });

  it("asks the small model first, then shows the main model only the file it picked", async () => {
    const result = await bugzero(["--triage-model", "ollama/small-model", "-n", "1"]);

    expect(server.requests[0].body.model).toBe("small-model");
    expect(promptOf(server.requests[0])).toContain("- src/b.ts");
    // The build script at the top of the project: its name starts like a build folder, and it is offered too.
    expect(promptOf(server.requests[0])).toContain("- build.js");
    expect(promptOf(server.requests[0])).not.toContain("CONTENT_OF");
    expect(server.requests[1].body.model).toBe("big-model");
    expect(promptOf(server.requests[1])).toContain("CONTENT_OF_A");
    expect(promptOf(server.requests[1])).not.toContain("CONTENT_OF_B");
    expect(promptOf(server.requests[1])).not.toContain("CONTENT_OF_C");
    expect(result.stdout).toContain("Triage on: ollama/small-model");
    expect(result.stdout).toContain("Showing 1 of 4 files: src/a.ts");
  });

  it("is turned on by triageModel in .bugzerorc", async () => {
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "ollama/big-model", triageModel: "ollama/small-model" }));

    await bugzero(["-n", "1"]);

    expect(server.requests[0].body.model).toBe("small-model");
    expect(server.requests[1].body.model).toBe("big-model");
  });

  it("shows every file, as it always has, when no triage model is set", async () => {
    await bugzero(["-n", "1"]);

    expect(server.requests[0].body.model).toBe("big-model");
    for (const name of ["A", "B", "C"]) expect(promptOf(server.requests[0])).toContain(`CONTENT_OF_${name}`);
  });

  it("says that --print-prompt does not use it, and sends nothing", async () => {
    const result = await bugzero(["--print-prompt", "--triage-model", "ollama/small-model"]);

    expect(server.requests).toEqual([]);
    expect(result.stderr).toContain("--print-prompt calls no model");
    for (const name of ["A", "B", "C"]) expect(result.stdout).toContain(`CONTENT_OF_${name}`);
  });

  it("rejects a blank --triage-model before running anything", async () => {
    const result = await bugzero(["--triage-model", " "]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("--triage-model must be a model name");
    expect(server.requests).toEqual([]);
  });
});
