import axios from "axios";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OpenRouterProvider } from "./openrouter";

vi.mock("axios", () => ({
  default: {
    post: vi.fn(),
  },
}));

const mockPost = vi.mocked(axios.post);

describe("OpenRouterProvider", () => {
  const ORIGINAL_API_KEY = process.env.OPENROUTER_API_KEY;
  let tmpDir: string;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-provider-test-"));
    mockPost.mockReset();
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    consoleErrorSpy.mockRestore();
    if (ORIGINAL_API_KEY === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = ORIGINAL_API_KEY;
  });

  it("throws when OPENROUTER_API_KEY is not set", async () => {
    delete process.env.OPENROUTER_API_KEY;
    const provider = new OpenRouterProvider();

    await expect(provider.invoke("fix this", { cwd: tmpDir })).rejects.toThrow(
      "Missing OPENROUTER_API_KEY environment variable."
    );
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("tells someone who has an Anthropic key how to use it, when OPENROUTER_API_KEY is missing", async () => {
    delete process.env.OPENROUTER_API_KEY;
    const saved = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "test-key";

    try {
      await expect(new OpenRouterProvider().invoke("fix this", { cwd: tmpDir })).rejects.toThrow("Missing OPENROUTER_API_KEY");
    } finally {
      if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = saved;
    }

    const printed = consoleErrorSpy.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(printed).toContain("To use Anthropic directly");
    expect(printed).toContain("claude-opus-5-5");
  });

  it("calls OpenRouter with the default model and returns the parsed result", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    mockPost.mockResolvedValueOnce({
      data: {
        choices: [{ message: { content: "fixed!" } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      },
    } as any);

    const provider = new OpenRouterProvider();
    const result = await provider.invoke("fix this", { cwd: tmpDir });

    expect(result).toEqual({
      content: "fixed!",
      model: "deepseek/deepseek-chat",
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    });

    expect(mockPost).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        model: "deepseek/deepseek-chat",
        messages: [{ role: "user", content: "fix this" }],
      },
      {
        headers: {
          Authorization: "Bearer test-key",
          "Content-Type": "application/json",
        },
      }
    );
  });

  it("limits the reply length when asked to, and says when the reply was cut off by it", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    mockPost.mockResolvedValueOnce({
      data: { choices: [{ message: { content: '{"rootC' }, finish_reason: "length" }] },
    } as any);

    const result = await new OpenRouterProvider().invoke("fix this", { cwd: tmpDir, maxTokens: 700 });

    expect(mockPost.mock.calls[0][1]).toEqual({
      model: "deepseek/deepseek-chat",
      messages: [{ role: "user", content: "fix this" }],
      max_tokens: 700,
    });
    expect(result.truncated).toBe(true);
  });

  it("does not call a normally finished reply cut off", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    mockPost.mockResolvedValueOnce({
      data: { choices: [{ message: { content: "done" }, finish_reason: "stop" }] },
    } as any);

    const result = await new OpenRouterProvider().invoke("fix this", { cwd: tmpDir, maxTokens: 700 });

    expect(result.truncated).toBeUndefined();
  });

  it("returns empty text, not null, when a reply has no content (a model can spend the whole limit thinking)", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    mockPost.mockResolvedValueOnce({
      data: { choices: [{ message: { content: null }, finish_reason: "length" }] },
    } as any);

    const result = await new OpenRouterProvider().invoke("fix this", { cwd: tmpDir, maxTokens: 700 });

    expect(result.content).toBe("");
  });

  it("uses the model configured in .bugzerorc for the target cwd", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    fs.writeFileSync(path.join(tmpDir, ".bugzerorc"), JSON.stringify({ model: "openai/gpt-4o" }), "utf-8");
    mockPost.mockResolvedValueOnce({
      data: { choices: [{ message: { content: "ok" } }] },
    } as any);

    const provider = new OpenRouterProvider();
    const result = await provider.invoke("fix this", { cwd: tmpDir });

    expect(result.model).toBe("openai/gpt-4o");
    expect(mockPost).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ model: "openai/gpt-4o" }),
      expect.any(Object)
    );
  });

  it("throws a wrapped error when the response payload itself contains an error", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    mockPost.mockResolvedValueOnce({
      data: { error: { message: "model not found" } },
    } as any);

    const provider = new OpenRouterProvider();
    await expect(provider.invoke("fix this", { cwd: tmpDir })).rejects.toThrow(
      "OpenRouter API failed: model not found"
    );
  });

  it("prefers the response error message when the request itself fails", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    mockPost.mockRejectedValueOnce({
      message: "Request failed with status code 401",
      response: { status: 401, data: { error: { message: "Invalid API key" } } },
    });

    const provider = new OpenRouterProvider();
    await expect(provider.invoke("fix this", { cwd: tmpDir })).rejects.toThrow(
      "OpenRouter API failed: Invalid API key"
    );
  });

  it("diagnoses a context-length error instead of blaming credits", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    mockPost.mockRejectedValueOnce({
      message: "Request failed with status code 400",
      response: {
        status: 400,
        data: { error: { message: "This model's maximum context length is 8192 tokens. However, you requested 12000 tokens." } },
      },
    });

    const provider = new OpenRouterProvider();
    await expect(provider.invoke("fix this", { cwd: tmpDir })).rejects.toThrow("OpenRouter API failed:");

    const printed = consoleErrorSpy.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(printed).toContain("context window");
    expect(printed).not.toContain("credit");
  });

  it("falls back to the raw error message when there is no response payload", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    mockPost.mockRejectedValueOnce(new Error("Network timeout"));

    const provider = new OpenRouterProvider();
    await expect(provider.invoke("fix this", { cwd: tmpDir })).rejects.toThrow(
      "OpenRouter API failed: Network timeout"
    );
  });
});
