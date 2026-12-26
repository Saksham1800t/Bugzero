import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeChat, type FakeChat } from "../../packages/ai-provider/src/fake-chat";
import { loadFixtures, type Fixture } from "./fixtures";
import { liveMarkdown, missingKey, modelTotals, parseLiveArgs, runComparison, runLiveFixture, type LiveResult, type LiveRun } from "./live";
import { aiProvider } from "./native";

vi.setConfig({ testTimeout: 120_000 });

// No real model is ever asked: the model is replaced in this process, or is a fake Ollama server on this machine.
// The names start with "ollama/", whose address points at a closed port, so even a mistake here stays local.
const OPTIONS = { maxAttempts: 2, timeoutSeconds: 60 };

const fixtureNamed = (id: string): Fixture => loadFixtures().find((fixture) => fixture.id === id)!;
const fix = (filePath: string, search: string, replace: string) =>
  JSON.stringify({ rootCause: "r", explanation: "e", patches: [{ filePath, search, replace }] });
const RIGHT_FIX = fix("src/price.js", "${curency}", "${currency}");

describe("runLiveFixture", () => {
  const asked: string[] = [];

  beforeEach(() => {
    asked.length = 0;
    vi.stubEnv("OLLAMA_HOST", "127.0.0.1:9");
    vi.stubEnv("OPENROUTER_API_KEY", "");
  });
  afterEach(() => {
    aiProvider.overrideProvider(undefined);
    vi.unstubAllEnvs();
  });

  /** A model that always answers `reply`, and records which model each request was for. */
  const answer = (reply: string) =>
    aiProvider.overrideProvider({
      async invoke(_prompt, options) {
        asked.push(aiProvider.modelFor(options));
        return { content: reply, model: "fake", usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } };
      },
    });

  it("asks the model it is given, and counts a fix to the expected file", async () => {
    answer(RIGHT_FIX);

    const run = await runLiveFixture(fixtureNamed("js-reference-error"), "ollama/a", OPTIONS);

    expect(run).toMatchObject({ model: "ollama/a", id: "js-reference-error", status: "fixed", attempts: 1, promptTokens: 100, completionTokens: 20 });
    expect(run.note).toBeUndefined();
    expect(new Set(asked)).toEqual(new Set(["ollama/a"]));
  });

  it("does not count checks that pass because another file was changed", async () => {
    // Turns the build into nothing, which "passes" without fixing anything.
    answer(fix("package.json", "node src/build.js", "node -e 0"));

    const run = await runLiveFixture(fixtureNamed("js-reference-error"), "ollama/a", OPTIONS);

    expect(run.status).toBe("fixed-elsewhere");
    expect(run.note).toContain("package.json");
  });

  it("says not fixed, after the attempts allowed, when the reply does not repair it", async () => {
    answer(fix("src/price.js", "amount.toFixed(2)", "amount.toFixed(3)"));

    const run = await runLiveFixture(fixtureNamed("js-reference-error"), "ollama/a", OPTIONS);

    expect(run.status).toBe("not-fixed");
    expect(run.attempts).toBe(2);
  });

  it("calls a failed request an error, which is not the model failing to fix it", async () => {
    aiProvider.overrideProvider({
      async invoke() {
        throw new Error("429 rate limited");
      },
    });

    const run = await runLiveFixture(fixtureNamed("js-reference-error"), "ollama/a", OPTIONS);

    expect(run.status).toBe("error");
    expect(run.note).toContain("429 rate limited");
  });

  it("skips a fixture whose language is not installed, without asking the model", async () => {
    answer(RIGHT_FIX);

    const run = await runLiveFixture(fixtureNamed("go-undefined-name"), "ollama/a", { ...OPTIONS, probe: () => false });

    expect(run.status).toBe("skipped");
    expect(asked).toEqual([]);
  });

  it("runs every model on every fixture, as many times as asked", async () => {
    answer(RIGHT_FIX);
    const seen: string[] = [];

    const result = await runComparison([fixtureNamed("js-reference-error")], ["ollama/a", "ollama/b"], { ...OPTIONS, runs: 2 }, (run) =>
      seen.push(`${run.model}#${run.run}`)
    );

    expect(seen).toEqual(["ollama/a#1", "ollama/a#2", "ollama/b#1", "ollama/b#2"]);
    expect(result).toMatchObject({ schemaVersion: 1, mode: "live", runs: 2, maxAttempts: 2, models: ["ollama/a", "ollama/b"], fixtures: ["js-reference-error"] });
    expect(result.bugzero).toMatch(/^\d+\.\d+\.\d+/);
    expect(result.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("the live results", () => {
  const run = (model: string, id: string, status: LiveRun["status"], extra: Partial<LiveRun> = {}): LiveRun => ({
    model,
    id,
    language: "javascript",
    run: 1,
    status,
    attempts: 1,
    promptTokens: 100,
    completionTokens: 10,
    durationMs: 5,
    ...extra,
  });
  const result: LiveResult = {
    schemaVersion: 1,
    mode: "live",
    bugzero: "1.0.1",
    date: "2026-01-02",
    node: "v24.0.0",
    platform: "linux",
    maxAttempts: 3,
    runs: 1,
    models: ["a", "b"],
    fixtures: ["one", "two", "three", "four"],
    results: [
      run("a", "one", "fixed"),
      run("a", "two", "fixed-elsewhere", { attempts: 2 }),
      run("a", "three", "not-fixed", { attempts: 3 }),
      run("a", "four", "error", { attempts: 0, promptTokens: 0, completionTokens: 0 }),
      run("b", "one", "skipped", { attempts: 0, promptTokens: 0, completionTokens: 0 }),
    ],
  };

  it("counts each model, leaving errors and skips out of what it fixed", () => {
    const [a, b] = modelTotals(result);

    expect(a).toEqual({ model: "a", attempted: 3, fixed: 1, elsewhere: 1, notFixed: 1, errors: 1, skipped: 0, averageAttempts: 2, tokens: 330 });
    expect(b).toMatchObject({ model: "b", attempted: 0, skipped: 1, averageAttempts: 0, tokens: 0 });
  });

  it("writes a table per model and per fixture, with what it was run with", () => {
    const text = liveMarkdown(result);

    expect(text).toContain("BugZero 1.0.1, 2026-01-02, Node.js v24.0.0 on linux. Up to 3 fix attempts, 1 run of each fixture.");
    expect(text).toContain("| a | 1 of 3 | 1 | 1 | 1 | 2.0 | 330 |");
    expect(text).toContain("| b | none ran | 0 | 0 | 0 | 0.0 | 0 |");
    expect(text).toContain("| one | javascript | ✅ | ⏭️ |");
    expect(text).toContain("| two | javascript | ⚠️ other files |  |");
    expect(text).toContain("| four | javascript | error |  |");
  });

  it("shows how often when a fixture was run more than once", () => {
    const text = liveMarkdown({ ...result, runs: 2, models: ["a"], results: [run("a", "one", "fixed"), run("a", "one", "not-fixed", { run: 2 })] });

    expect(text).toContain("2 runs of each fixture");
    expect(text).toContain("| one | javascript | 1/2 |");
  });
});

describe("live benchmark options", () => {
  it("reads models, and has the same number of attempts as rescue unless told", () => {
    expect(parseLiveArgs(["--model", "a", "--model", "b,a"])).toEqual({ models: ["a", "b"], only: [], runs: 1, maxAttempts: 3, timeoutSeconds: 120 });
    expect(
      parseLiveArgs(["--model", "a", "--only", "x,y", "--runs", "3", "--max-attempts", "1", "--timeout", "9", "--max-tokens", "500", "--json", "r.json", "--markdown", "r.md"])
    ).toEqual({ models: ["a"], only: ["x", "y"], runs: 3, maxAttempts: 1, timeoutSeconds: 9, maxTokens: 500, json: "r.json", markdown: "r.md" });
  });

  it.each([
    [[], "--model"],
    [["--model"], "needs a value"],
    [["--model", "a", "--runs", "0"], "--runs"],
    [["--model", "a", "--max-attempts", "two"], "--max-attempts"],
    [["--model", "a", "--frobnicate"], "Unknown option"],
  ])("refuses %j", (argv, message) => {
    expect(() => parseLiveArgs(argv)).toThrow(message);
  });

  it.each([
    ["deepseek/deepseek-chat", "OPENROUTER_API_KEY"],
    ["claude-haiku-5-5", "ANTHROPIC_API_KEY"],
    ["gpt-4o-mini", "OPENAI_API_KEY"],
    ["gemini-2.5-flash", "GEMINI_API_KEY"],
  ])("knows %s needs %s", (model, name) => {
    expect(missingKey(model, {})).toBe(name);
    expect(missingKey(model, { [name]: "k" })).toBeUndefined();
  });

  it("needs no key for a model on this machine", () => {
    expect(missingKey("ollama/qwen", {})).toBeUndefined();
  });
});

// The built script (`pnpm build` makes bench/dist/live.js), with a fake Ollama server as the model.
describe("bench/live.ts", () => {
  const LIVE = path.resolve(__dirname, "..", "dist", "live.js");
  let dir: string;
  let server: FakeChat | undefined;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-live-cli-"));
  });
  afterEach(async () => {
    await server?.close();
    server = undefined;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function live(args: string[], extra: Record<string, string> = {}) {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const name of Object.keys(env)) if (/^(?:OPENROUTER|ANTHROPIC|OPENAI|GEMINI|GOOGLE|OLLAMA)_/.test(name)) delete env[name];
    Object.assign(env, { OLLAMA_HOST: "127.0.0.1:9" }, extra);
    return new Promise<{ stdout: string; stderr: string; status: number | null }>((resolve) => {
      const child = spawn(process.execPath, [LIVE, ...args], { env });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("close", (status) => resolve({ stdout, stderr, status }));
    });
  }

  it("repairs a fixture with the model and writes both result files", async () => {
    server = await startFakeChat(() => ({ text: RIGHT_FIX, promptTokens: 50, completionTokens: 7 }));
    const json = path.join(dir, "live.json");
    const markdown = path.join(dir, "live.md");

    const result = await live(["--model", "ollama/fake", "--only", "js-reference-error", "--json", json, "--markdown", markdown], {
      OLLAMA_HOST: server.url,
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("fixed");
    expect(result.stdout).toContain("| ollama/fake | 1 of 1 |");
    expect(server.requests[0].body.model).toBe("fake");
    expect(JSON.parse(fs.readFileSync(json, "utf8")).results[0]).toMatchObject({ status: "fixed", promptTokens: 50, completionTokens: 7 });
    expect(fs.readFileSync(markdown, "utf8")).toContain("## BugZero live benchmark");
  });

  it("stops before anything runs when a model's key is not set", async () => {
    const result = await live(["--model", "claude-haiku-5-5"]);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("ANTHROPIC_API_KEY");
    expect(result.stdout).not.toContain("Running");
  });

  it("exits 1 when no request got an answer", async () => {
    const result = await live(["--model", "ollama/fake", "--only", "js-reference-error"]);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("error");
  });
});
