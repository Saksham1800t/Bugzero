import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessLines, projectLines, runInit } from "./init";
import { DIRECT_CHOICES, OPENROUTER_CHOICES } from "./models";

describe("runInit", () => {
  let dir: string;
  let lines: string[];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-init-test-"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo", scripts: { build: "tsc", test: "vitest run" } }));
    lines = [];
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const configPath = () => path.join(dir, ".bugzerorc");
  const config = () => JSON.parse(fs.readFileSync(configPath(), "utf8"));
  const printed = () => lines.join("\n");

  /** Runs init as a person who gives these answers in turn. */
  function run(answers: string[], extra: { yes?: boolean; env?: NodeJS.ProcessEnv; fetchModelIds?: () => Promise<string[]> } = {}) {
    const asked: string[] = [];
    const ask = vi.fn(async (question: string) => {
      asked.push(question);
      return answers.shift() ?? "";
    });
    const result = runInit({
      cwd: dir,
      yes: extra.yes ?? false,
      ask,
      log: (line) => lines.push(line),
      env: extra.env ?? {},
      fetchModelIds: extra.fetchModelIds ?? (async () => Promise.reject(new Error("offline"))),
    });
    return { result, ask, asked };
  }

  it("with --yes asks nothing, fetches nothing, and writes the suggested model", async () => {
    const fetchModelIds = vi.fn(async () => []);
    const { result, ask } = run([], { yes: true, fetchModelIds });

    expect(await result).toEqual({ exitCode: 0, outcome: "created", model: "deepseek/deepseek-chat" });
    expect(config()).toEqual({ model: "deepseek/deepseek-chat" });
    expect(ask).not.toHaveBeenCalled();
    expect(fetchModelIds).not.toHaveBeenCalled();
  });

  it("with --yes suggests a model of the one service whose key is set", async () => {
    const { result } = run([], { yes: true, env: { ANTHROPIC_API_KEY: "x" } });

    expect((await result).model).toBe("claude-sonnet-5-5");
    expect(config().model).toBe("claude-sonnet-5-5");
  });

  it("shows what it found in the project", async () => {
    await run([], { yes: true }).result;

    expect(printed()).toContain("build:");
    expect(printed()).toContain("npm run build");
    expect(printed()).toContain("npm run test");
    expect(printed()).toContain("lint:");
    expect(printed()).toContain("nothing to run");
  });

  it("lets the person pick a model from the list by number", async () => {
    const { result, asked } = run(["2"], { fetchModelIds: async () => OPENROUTER_CHOICES.map((choice) => choice.id) });

    expect((await result).model).toBe(OPENROUTER_CHOICES[1].id);
    expect(config()).toEqual({ model: OPENROUTER_CHOICES[1].id });
    expect(asked[0]).toContain(`1-${OPENROUTER_CHOICES.length + DIRECT_CHOICES.length + 1}`);
  });

  it("takes the suggestion when the person just presses Enter", async () => {
    const { result } = run([""]);

    expect((await result).model).toBe("deepseek/deepseek-chat");
    expect(printed()).toContain("<- suggested");
  });

  it("says when the live list could not be fetched, and still offers the built-in one", async () => {
    await run(["1"]).result;

    expect(printed()).toContain("Failed to fetch models list");
    expect(printed()).toContain("DeepSeek V3");
    expect(printed()).toContain("Qwen2.5 Coder 7B");
  });

  it("offers only the OpenRouter models the live list still has", async () => {
    const live = OPENROUTER_CHOICES.map((choice) => choice.id).filter((id) => id !== "qwen/qwen3-coder");

    await run(["1"], { fetchModelIds: async () => live }).result;

    expect(printed()).not.toContain("qwen/qwen3-coder");
  });

  it("takes a model typed in, after the last number", async () => {
    const count = OPENROUTER_CHOICES.length + DIRECT_CHOICES.length;
    const { result } = run([String(count + 1), "  mistralai/codestral-2508 "]);

    expect((await result).model).toBe("mistralai/codestral-2508");
    expect(config().model).toBe("mistralai/codestral-2508");
  });

  it.each([["abc"], ["0"], ["99"], ["1.5"]])("writes nothing for the answer %j", async (answer) => {
    const { result } = run([answer]);

    expect(await result).toEqual({ exitCode: 1, outcome: "cancelled" });
    expect(fs.existsSync(configPath())).toBe(false);
    expect(printed()).toContain("Invalid selection");
  });

  it("writes nothing when a typed model is left empty", async () => {
    const count = OPENROUTER_CHOICES.length + DIRECT_CHOICES.length;
    const { result } = run([String(count + 1), "   "]);

    expect((await result).outcome).toBe("cancelled");
    expect(fs.existsSync(configPath())).toBe(false);
  });

  describe("when .bugzerorc is already there", () => {
    it("leaves a file that names a model exactly as it was, and asks nothing", async () => {
      const original = '{\n  "model": "claude-opus-5-5",\n  "protect": ["secrets/**"]\n}\n';
      fs.writeFileSync(configPath(), original);

      const { result, ask } = run([]);

      expect(await result).toEqual({ exitCode: 0, outcome: "unchanged", model: "claude-opus-5-5" });
      expect(fs.readFileSync(configPath(), "utf8")).toBe(original);
      expect(ask).not.toHaveBeenCalled();
      expect(printed()).toContain("left as it is");
    });

    it("adds only the model to a file that has other settings, keeping them", async () => {
      fs.writeFileSync(configPath(), JSON.stringify({ protect: ["secrets/**"], maxTokens: 5000 }));

      const { result } = run([], { yes: true });

      expect((await result).outcome).toBe("added");
      expect(config()).toEqual({ protect: ["secrets/**"], maxTokens: 5000, model: "deepseek/deepseek-chat" });
    });

    it("uses the commands in the file when it describes the project", async () => {
      fs.writeFileSync(configPath(), JSON.stringify({ model: "gpt-6.2-sol", commands: { build: "make", test: false } }));

      await run([]).result;

      expect(printed()).toContain("make  (from .bugzerorc)");
      expect(printed()).toContain("off (turned off in .bugzerorc)");
    });

    it("stops, and does not touch a file that cannot be read", async () => {
      fs.writeFileSync(configPath(), "{ not json");

      await expect(run([], { yes: true }).result).rejects.toThrow("is not valid JSON");
      expect(fs.readFileSync(configPath(), "utf8")).toBe("{ not json");
    });
  });

  it("says what the chosen model needs before the first run", async () => {
    await run([], { yes: true, env: { ANTHROPIC_API_KEY: "sk-secret" } }).result;

    expect(printed()).toContain("ANTHROPIC_API_KEY is set");
    expect(printed()).not.toContain("sk-secret");
  });

  it("warns when there is nothing to run, and still writes the model", async () => {
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo" }));

    const { result } = run([], { yes: true });

    expect((await result).exitCode).toBe(0);
    expect(printed()).toContain("found no build, lint or test");
  });
});

describe("accessLines", () => {
  it("names the key that is missing, without a value", () => {
    expect(accessLines("gpt-6.2-sol", {}).join("\n")).toContain("OPENAI_API_KEY");
    expect(accessLines("gpt-6.2-sol", {}).join("\n")).toContain("not set yet");
  });

  it("tells a local model's owner to pull it", () => {
    expect(accessLines("ollama/qwen2.5-coder:7b", {}).join("\n")).toContain("ollama pull qwen2.5-coder:7b");
  });
});

describe("projectLines", () => {
  it("names the kind of project when it is not a Node.js one", () => {
    const lines = projectLines({
      framework: "unknown",
      packageManager: "none",
      kind: "Go",
      steps: [{ step: "build", command: "go build ./...", source: "default" }],
    });

    expect(lines.join("\n")).toContain("Go project");
    expect(lines.join("\n")).toContain("go build ./...  (BugZero's default)");
  });
});
