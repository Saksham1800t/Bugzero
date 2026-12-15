import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIProvider } from "./provider";
import { createProvider, providerFor } from "./routing";

describe("providerFor", () => {
  it.each(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2", "claude-opus-4-6", "claude-haiku-4-5"])(
    "sends %s straight to Anthropic",
    (model) => {
      expect(providerFor(model)).toBe("anthropic");
    }
  );

  it.each(["anthropic/claude-opus-5-5", "anthropic/claude-3.5-sonnet", "deepseek/deepseek-chat", "openai/gpt-4o", "meta-llama/llama-3-70b"])(
    "leaves %s on OpenRouter, whose model names have a slash",
    (model) => {
      expect(providerFor(model)).toBe("openrouter");
    }
  );

  it.each(["gpt-4o", "gpt-4.1", "gpt-5.5", "gpt-6.3-astra", "gpt-6-luna", "chatgpt-4o-latest", "o1", "o3", "o3-mini", "o4-mini"])(
    "sends %s straight to OpenAI",
    (model) => {
      expect(providerFor(model)).toBe("openai");
    }
  );

  it.each(["openai/gpt-4o", "openai/o3"])("leaves %s on OpenRouter", (model) => {
    expect(providerFor(model)).toBe("openrouter");
  });

  it.each(["ollama/llama3.2", "ollama/qwen2.5-coder:7b", "ollama/library/model:latest"])("sends %s to Ollama on this machine", (model) => {
    expect(providerFor(model)).toBe("ollama");
  });

  it.each(["ollama", "ollamafoo/model", "my-ollama/llama3"])("does not take %s for an Ollama model", (model) => {
    expect(providerFor(model)).toBe("openrouter");
  });

  it.each(["gemini-2.5-flash", "gemini-2.5-pro", "gemini-3.8-flash", "gemini-4-carbon"])("sends %s straight to Gemini", (model) => {
    expect(providerFor(model)).toBe("gemini");
  });

  it.each(["google/gemini-2.5-pro", "google/gemini-flash-1.5"])("leaves %s on OpenRouter", (model) => {
    expect(providerFor(model)).toBe("openrouter");
  });

  it.each(["", "gemma-3", "llama3", "ogre-1", "omni"])("treats a bare name BugZero does not know, such as %j, as OpenRouter", (model) => {
    expect(providerFor(model)).toBe("openrouter");
  });
});

describe("createProvider", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-routing-test-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function fakes() {
    const anthropic = { invoke: vi.fn(async () => ({ content: "from anthropic", model: "claude-opus-5-5" })) };
    const openai = { invoke: vi.fn(async () => ({ content: "from openai", model: "gpt-4o" })) };
    const ollama = { invoke: vi.fn(async () => ({ content: "from ollama", model: "ollama/llama3.2" })) };
    const gemini = { invoke: vi.fn(async () => ({ content: "from gemini", model: "gemini-2.5-flash" })) };
    const openrouter = { invoke: vi.fn(async () => ({ content: "from openrouter", model: "deepseek/deepseek-chat" })) };
    const provider = createProvider({
      anthropic: anthropic as AIProvider,
      gemini: gemini as AIProvider,
      ollama: ollama as AIProvider,
      openai: openai as AIProvider,
      openrouter: openrouter as AIProvider,
    });
    return { anthropic, gemini, ollama, openai, openrouter, provider };
  }

  it("uses OpenRouter when the project sets no model", async () => {
    const { provider, anthropic, openrouter } = fakes();

    const result = await provider.invoke("fix", { cwd: dir });

    expect(result.content).toBe("from openrouter");
    expect(openrouter.invoke).toHaveBeenCalledWith("fix", { cwd: dir });
    expect(anthropic.invoke).not.toHaveBeenCalled();
  });

  it("uses Anthropic for a Claude model named without a slash, passing the options on", async () => {
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "claude-opus-5-5" }));
    const { provider, anthropic, openrouter } = fakes();

    const result = await provider.invoke("fix", { cwd: dir, maxTokens: 900 });

    expect(result.content).toBe("from anthropic");
    expect(anthropic.invoke).toHaveBeenCalledWith("fix", { cwd: dir, maxTokens: 900 });
    expect(openrouter.invoke).not.toHaveBeenCalled();
  });

  it("uses OpenAI for a GPT model named without a slash, passing the options on", async () => {
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "gpt-4o" }));
    const { provider, anthropic, openai, openrouter } = fakes();

    const result = await provider.invoke("fix", { cwd: dir, maxTokens: 900 });

    expect(result.content).toBe("from openai");
    expect(openai.invoke).toHaveBeenCalledWith("fix", { cwd: dir, maxTokens: 900 });
    expect(anthropic.invoke).not.toHaveBeenCalled();
    expect(openrouter.invoke).not.toHaveBeenCalled();
  });

  it("uses Ollama for an ollama/ model, passing the options on", async () => {
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "ollama/llama3.2" }));
    const { provider, ollama, anthropic, gemini, openai, openrouter } = fakes();

    const result = await provider.invoke("fix", { cwd: dir, maxTokens: 900 });

    expect(result.content).toBe("from ollama");
    expect(ollama.invoke).toHaveBeenCalledWith("fix", { cwd: dir, maxTokens: 900 });
    for (const other of [anthropic, gemini, openai, openrouter]) expect(other.invoke).not.toHaveBeenCalled();
  });

  it("uses Gemini for a Gemini model named without a slash, passing the options on", async () => {
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "gemini-2.5-flash" }));
    const { provider, anthropic, gemini, openai, openrouter } = fakes();

    const result = await provider.invoke("fix", { cwd: dir, maxTokens: 900 });

    expect(result.content).toBe("from gemini");
    expect(gemini.invoke).toHaveBeenCalledWith("fix", { cwd: dir, maxTokens: 900 });
    expect(anthropic.invoke).not.toHaveBeenCalled();
    expect(openai.invoke).not.toHaveBeenCalled();
    expect(openrouter.invoke).not.toHaveBeenCalled();
  });

  it("keeps a Claude model reached through OpenRouter on OpenRouter", async () => {
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "anthropic/claude-opus-5-5" }));
    const { provider, openrouter } = fakes();

    await provider.invoke("fix", { cwd: dir });

    expect(openrouter.invoke).toHaveBeenCalled();
  });

  it("routes by the model a request names, whatever .bugzerorc says, passing that model on", async () => {
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "claude-opus-5-5" }));
    const { provider, anthropic, gemini } = fakes();

    const result = await provider.invoke("pick", { cwd: dir, model: "gemini-2.5-flash", maxTokens: 300 });

    expect(result.content).toBe("from gemini");
    expect(gemini.invoke).toHaveBeenCalledWith("pick", { cwd: dir, model: "gemini-2.5-flash", maxTokens: 300 });
    expect(anthropic.invoke).not.toHaveBeenCalled();
  });

  it("ignores a blank model on a request and uses the project's", async () => {
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "claude-opus-5-5" }));
    const { provider, anthropic } = fakes();

    await provider.invoke("fix", { cwd: dir, model: "" });

    expect(anthropic.invoke).toHaveBeenCalled();
  });

  it("chooses again for each request, so a model changed between attempts is followed", async () => {
    const { provider, anthropic, openrouter } = fakes();

    await provider.invoke("one", { cwd: dir });
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "claude-haiku-5-5" }));
    await provider.invoke("two", { cwd: dir });

    expect(openrouter.invoke).toHaveBeenCalledTimes(1);
    expect(anthropic.invoke).toHaveBeenCalledTimes(1);
  });
});
