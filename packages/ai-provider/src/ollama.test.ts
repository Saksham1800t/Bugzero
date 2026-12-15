import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axios from "axios";
import { startFakeChat, type FakeChat, type FakeChatReply } from "./fake-chat";
import { OllamaProvider, ollamaAddress } from "./ollama";

describe("ollamaAddress", () => {
  it.each([
    [undefined, "http://127.0.0.1:11434"],
    ["", "http://127.0.0.1:11434"],
    ["   ", "http://127.0.0.1:11434"],
    ["127.0.0.1:11434", "http://127.0.0.1:11434"],
    ["localhost", "http://localhost:11434"],
    [":8080", "http://127.0.0.1:8080"],
    ["0.0.0.0:11434", "http://127.0.0.1:11434"],
    ["0.0.0.0", "http://127.0.0.1:11434"],
    ["http://gpu-box:11500", "http://gpu-box:11500"],
    ["http://gpu-box:11500/", "http://gpu-box:11500"],
    ["https://ollama.example.com", "https://ollama.example.com"],
  ])("reads OLLAMA_HOST=%j as %s", (host, expected) => {
    expect(ollamaAddress(host)).toBe(expected);
  });

  it("explains an OLLAMA_HOST that is not an address", () => {
    expect(() => ollamaAddress("http://")).toThrow(/OLLAMA_HOST/);
  });
});

// Details that are Ollama's own. What every provider shares is checked in contract.test.ts.
describe("OllamaProvider", () => {
  let dir: string;
  let server: FakeChat | undefined;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  const NAMES = ["OLLAMA_HOST", "OPENROUTER_API_KEY", "OPENAI_API_KEY"];
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-ollama-test-"));
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "ollama/qwen2.5-coder:7b" }));
    for (const name of NAMES) {
      saved.set(name, process.env[name]);
      delete process.env[name];
    }
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    await server?.close();
    server = undefined;
    for (const [name, value] of saved) {
      delete process.env[name];
      if (value !== undefined) process.env[name] = value;
    }
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function start(respond: (index: number) => FakeChatReply = () => ({ text: "fixed!" })) {
    server = await startFakeChat((_request, index) => respond(index));
    process.env.OLLAMA_HOST = server.url;
    return server;
  }
  const printed = () => consoleErrorSpy.mock.calls.map((call) => call.join(" ")).join("\n");

  it("posts to /v1/chat/completions at OLLAMA_HOST", async () => {
    const fake = await start();

    await new OllamaProvider().invoke("fix this", { cwd: dir });

    expect(fake.requests[0].method).toBe("POST");
    expect(fake.requests[0].url).toBe("/v1/chat/completions");
  });

  it("goes to this machine, port 11434, when OLLAMA_HOST is not set", async () => {
    const post = vi.spyOn(axios, "post").mockResolvedValue({ data: { choices: [{ message: { content: "ok" } }] } });

    await new OllamaProvider().invoke("fix this", { cwd: dir });

    expect(post.mock.calls[0][0]).toBe("http://127.0.0.1:11434/v1/chat/completions");
  });

  it("asks for the model by the name Ollama knows, without the ollama/ prefix, and reports it as configured", async () => {
    const fake = await start();

    const result = await new OllamaProvider().invoke("fix this", { cwd: dir });

    expect(fake.requests[0].body.model).toBe("qwen2.5-coder:7b");
    expect(result.model).toBe("ollama/qwen2.5-coder:7b");
  });

  it("sends no key, even when other services' keys are set, because it needs none", async () => {
    const fake = await start();
    process.env.OPENROUTER_API_KEY = "must-not-be-sent";
    process.env.OPENAI_API_KEY = "must-not-be-sent";

    await new OllamaProvider().invoke("fix this", { cwd: dir });

    expect(fake.requests[0].headers.authorization).toBeUndefined();
    expect(JSON.stringify(fake.requests[0])).not.toContain("must-not-be-sent");
  });

  it("asks for the reply limit as max_tokens", async () => {
    const fake = await start();

    await new OllamaProvider().invoke("fix this", { cwd: dir, maxTokens: 900 });

    expect(fake.requests[0].body.max_tokens).toBe(900);
    expect(fake.requests[0].body).not.toHaveProperty("max_completion_tokens");
  });

  it("says where it tried, and how to start Ollama, when nothing is listening", async () => {
    const fake = await start();
    const address = fake.url;
    await fake.close();

    await expect(new OllamaProvider().invoke("fix this", { cwd: dir })).rejects.toThrow("Ollama API failed");

    expect(printed()).toContain(`Could not reach Ollama at ${address}`);
    expect(printed()).toContain("ollama serve");
  });

  it("tells how to download a model Ollama does not have", async () => {
    await start(() => ({ status: 404, json: { error: { message: 'model "qwen2.5-coder:7b" not found, try pulling it first', type: "api_error", code: null } } }));

    await expect(new OllamaProvider().invoke("fix this", { cwd: dir })).rejects.toThrow('Ollama API failed: model "qwen2.5-coder:7b" not found');

    expect(printed()).toContain("ollama pull qwen2.5-coder:7b");
  });

  it("explains an OLLAMA_HOST that is not an address, without sending anything", async () => {
    process.env.OLLAMA_HOST = "http://";

    await expect(new OllamaProvider().invoke("fix this", { cwd: dir })).rejects.toThrow(/OLLAMA_HOST/);
  });
});
