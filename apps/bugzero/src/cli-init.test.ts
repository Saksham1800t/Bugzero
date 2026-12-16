import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI. None of them can reach a model, and `vibe` is pointed at a proxy that is not
// there, so its request for OpenRouter's public model list fails at once and the built-in list is shown.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero init and vibe", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-init-test-"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo", scripts: { build: "tsc", test: "vitest run" } }));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function bugzero(args: string[], extraEnv: Record<string, string> = {}) {
    const env: NodeJS.ProcessEnv = { ...process.env, ...extraEnv };
    for (const name of ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"]) {
      if (!(name in extraEnv)) delete env[name];
    }
    return new Promise<{ stdout: string; stderr: string; status: number | null }>((resolve) => {
      const child = spawn(process.execPath, [CLI, ...args], { env, cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("close", (status) => resolve({ stdout, stderr, status }));
      child.stdin.end();
    });
  }

  const config = () => JSON.parse(fs.readFileSync(path.join(dir, ".bugzerorc"), "utf8"));

  it("is shown in the help", async () => {
    const result = await bugzero(["--help"]);

    expect(result.stdout).toContain("init");
    const init = await bugzero(["init", "--help"]);
    expect(init.stdout).toContain("--yes");
    expect(init.stdout).toContain("--path <dir>");
  });

  it("init --yes writes .bugzerorc and says what it found and what to do next", async () => {
    const result = await bugzero(["init", "--yes"]);

    expect(result.status).toBe(0);
    expect(config()).toEqual({ model: "deepseek/deepseek-chat" });
    expect(result.stdout).toContain("npm run build");
    expect(result.stdout).toContain("Created .bugzerorc");
    expect(result.stdout).toContain("OPENROUTER_API_KEY");
    expect(result.stdout).toContain("bugzero hunt --no-ai-report");
  });

  it("init --yes follows the one key that is set", async () => {
    const result = await bugzero(["init", "--yes"], { GEMINI_API_KEY: "test-key" });

    expect(result.status).toBe(0);
    expect(config().model).toBe("gemini-3.8-flash");
    expect(result.stdout).not.toContain("test-key");
  });

  it("init works on the project named by --path", async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-init-other-"));
    try {
      fs.writeFileSync(path.join(other, "package.json"), JSON.stringify({ name: "other" }));

      const result = await bugzero(["init", "--yes", "--path", other]);

      expect(result.status).toBe(0);
      expect(JSON.parse(fs.readFileSync(path.join(other, ".bugzerorc"), "utf8")).model).toBe("deepseek/deepseek-chat");
      expect(fs.existsSync(path.join(dir, ".bugzerorc"))).toBe(false);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it("init leaves a .bugzerorc that already names a model exactly as it is", async () => {
    const original = '{ "model": "claude-opus-5-5", "tools": true }\n';
    fs.writeFileSync(path.join(dir, ".bugzerorc"), original);

    const result = await bugzero(["init", "--yes"]);

    expect(result.status).toBe(0);
    expect(fs.readFileSync(path.join(dir, ".bugzerorc"), "utf8")).toBe(original);
    expect(result.stdout).toContain("was not changed");
  });

  it("init stops at a .bugzerorc that cannot be used, and does not touch it", async () => {
    fs.writeFileSync(path.join(dir, ".bugzerorc"), "{ not json");

    const result = await bugzero(["init", "--yes"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is not valid JSON");
    expect(fs.readFileSync(path.join(dir, ".bugzerorc"), "utf8")).toBe("{ not json");
  });

  it("init without --yes needs a terminal, and says so before writing anything", async () => {
    const result = await bugzero(["init"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("needs an interactive terminal");
    expect(result.stderr).toContain("--yes");
    expect(fs.existsSync(path.join(dir, ".bugzerorc"))).toBe(false);
  });

  it("vibe, offline, lists current models, the direct ones included, and none that are retired", async () => {
    const dead = "http://127.0.0.1:1";
    const result = await bugzero(["vibe"], { HTTPS_PROXY: dead, https_proxy: dead, HTTP_PROXY: dead, http_proxy: dead, NO_PROXY: "", no_proxy: "" });

    expect(result.stderr + result.stdout).toContain("Failed to fetch models list");
    expect(result.stdout).toContain("anthropic/claude-sonnet-5.5");
    expect(result.stdout).toContain("claude-sonnet-5-5");
    expect(result.stdout).toContain("ollama/qwen2.5-coder:7b");
    expect(result.stdout).not.toContain("claude-3.5-sonnet");
    expect(result.stdout).not.toContain("gemini-2.5");
  });
});
