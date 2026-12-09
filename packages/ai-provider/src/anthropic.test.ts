import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnthropicProvider } from "./anthropic";
import { startFakeAnthropic, type FakeAnthropic, type FakeReply } from "./fake-anthropic";

// The real SDK talks to a local fake server: nothing here leaves the machine, and no real key is used.
const ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_PROFILE",
  "ANTHROPIC_CONFIG_DIR",
  "ANTHROPIC_FEDERATION_RULE_ID",
  "ANTHROPIC_IDENTITY_TOKEN",
  "ANTHROPIC_IDENTITY_TOKEN_FILE",
];

describe("AnthropicProvider", () => {
  let dir: string;
  let server: FakeAnthropic | undefined;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-anthropic-test-"));
    for (const name of ENV) {
      saved.set(name, process.env[name]);
      delete process.env[name];
    }
    // No sign-in profile on this machine can be found, so only the variables a test sets count.
    process.env.ANTHROPIC_CONFIG_DIR = path.join(dir, "no-profile");
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    await server?.close();
    server = undefined;
    for (const [name, value] of saved) {
      delete process.env[name];
      if (value !== undefined) process.env[name] = value;
    }
    consoleErrorSpy.mockRestore();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function start(respond: (index: number) => FakeReply = () => ({ message: { text: "fixed!" } })) {
    server = await startFakeAnthropic((_request, index) => respond(index));
    process.env.ANTHROPIC_BASE_URL = server.url;
    process.env.ANTHROPIC_API_KEY = "test-key";
    return server;
  }

  const useModel = (model: string) => fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model }));
  const printed = () => consoleErrorSpy.mock.calls.map((call) => call.join(" ")).join("\n");
  const provider = () => new AnthropicProvider({ maxRetries: 0 });

  it("sends one streamed request with the configured model and the prompt, signed with the key", async () => {
    const fake = await start();
    useModel("claude-haiku-4-5");

    const result = await provider().invoke("fix this", { cwd: dir });

    expect(fake.requests).toHaveLength(1);
    const [request] = fake.requests;
    expect(request.method).toBe("POST");
    expect(request.url).toBe("/v1/messages");
    expect(request.headers.authorization).toBe("Bearer test-key");
    expect(request.body).toMatchObject({ model: "claude-haiku-4-5", stream: true, messages: [{ role: "user", content: "fix this" }] });
    expect(result.content).toBe("fixed!");
    expect(result.model).toBe("claude-haiku-4-5");
  });

  it("asks for a long reply unless told otherwise, and never sets what some models reject", async () => {
    const fake = await start();
    useModel("claude-haiku-4-5");

    await provider().invoke("fix this", { cwd: dir });

    expect(fake.requests[0].body.max_tokens).toBe(32_000);
    for (const field of ["thinking", "temperature", "top_p", "top_k", "output_config", "tool_choice"]) {
      expect(fake.requests[0].body).not.toHaveProperty(field);
    }
  });

  it("limits the reply length when asked to", async () => {
    const fake = await start();
    useModel("claude-haiku-4-5");

    await provider().invoke("fix this", { cwd: dir, maxTokens: 700 });

    expect(fake.requests[0].body.max_tokens).toBe(700);
  });

  it("counts the tokens read from and written to the cache as prompt tokens", async () => {
    await start(() => ({ message: { inputTokens: 100, cacheReadTokens: 2000, cacheCreationTokens: 300, outputTokens: 50 } }));
    useModel("claude-haiku-4-5");

    const result = await provider().invoke("fix this", { cwd: dir });

    expect(result.usage).toEqual({ prompt_tokens: 2400, completion_tokens: 50, total_tokens: 2450 });
  });

  it("says when the reply was cut off by its limit", async () => {
    await start(() => ({ message: { text: '{"rootC', stopReason: "max_tokens" } }));
    useModel("claude-haiku-4-5");

    expect((await provider().invoke("fix this", { cwd: dir, maxTokens: 700 })).truncated).toBe(true);
  });

  it("does not call a normally finished reply cut off", async () => {
    await start();
    useModel("claude-haiku-4-5");

    expect((await provider().invoke("fix this", { cwd: dir })).truncated).toBeUndefined();
  });

  it("returns empty text, not an error, when a reply has no text (the limit can be spent thinking)", async () => {
    await start(() => ({ message: { text: "", stopReason: "max_tokens" } }));
    useModel("claude-haiku-4-5");

    const result = await provider().invoke("fix this", { cwd: dir, maxTokens: 700 });

    expect(result.content).toBe("");
    expect(result.truncated).toBe(true);
  });

  describe("when the model declines, a fallback is asked for", () => {
    it.each(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"])("with %s", async (model) => {
      const fake = await start();
      useModel(model);

      await provider().invoke("fix this", { cwd: dir });

      expect(fake.requests[0].url).toBe("/v1/messages");
      expect(fake.requests[0].headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
      expect(fake.requests[0].body.fallbacks).toBe("default");
    });

    it.each(["claude-haiku-4-5", "claude-haiku-5-5", "claude-opus-4-6", "claude-sonnet-4-6"])("but not with %s, which does not support it", async (model) => {
      const fake = await start();
      useModel(model);

      await provider().invoke("fix this", { cwd: dir });

      expect(fake.requests[0].url).toBe("/v1/messages");
      expect(fake.requests[0].headers["anthropic-beta"]).toBeUndefined();
      expect(fake.requests[0].body).not.toHaveProperty("fallbacks");
    });

    it("and reports the model that answered, when a fallback did", async () => {
      await start(() => ({
        message: { text: "fixed!", model: "claude-opus-4-8", usage: { iterations: [{ type: "fallback_message", input_tokens: 1, output_tokens: 1 }] } },
      }));
      useModel("claude-opus-5-5");

      const result = await provider().invoke("fix this", { cwd: dir });

      expect(result.model).toBe("claude-opus-4-8");
    });
  });

  it("stops with a clear message when the model declines and nothing could take over", async () => {
    await start(() => ({ message: { stopReason: "refusal", stopDetails: { type: "refusal", category: "cyber", explanation: "no" } } }));
    useModel("claude-opus-5-5");

    await expect(provider().invoke("fix this", { cwd: dir })).rejects.toThrow("Claude declined this request (category: cyber)");
    expect(printed()).toContain("declined");
  });

  describe("without credentials", () => {
    it("says how to set them, and never contacts the server", async () => {
      const fake = await start();
      delete process.env.ANTHROPIC_API_KEY;
      useModel("claude-opus-5-5");

      await expect(provider().invoke("fix this", { cwd: dir })).rejects.toThrow("Missing Anthropic credentials.");

      expect(fake.requests).toEqual([]);
      expect(printed()).toContain("ANTHROPIC_API_KEY");
      expect(printed()).toContain("ant auth login");
      expect(printed()).toContain("claude-opus-5-5");
    });
  });

  describe("when the request fails", () => {
    it("reports the API's own message, with a hint, for a bad key", async () => {
      await start(() => ({ status: 401, json: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } } }));
      useModel("claude-opus-5-5");

      await expect(provider().invoke("fix this", { cwd: dir })).rejects.toThrow("Anthropic API failed: invalid x-api-key");

      expect(printed()).toContain("Anthropic API Error: invalid x-api-key");
      expect(printed()).toContain("ANTHROPIC_API_KEY");
    });

    it("diagnoses a low credit balance", async () => {
      await start(() => ({
        status: 400,
        json: { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } },
      }));
      useModel("claude-opus-5-5");

      await expect(provider().invoke("fix this", { cwd: dir })).rejects.toThrow("Anthropic API failed");

      expect(printed()).toContain("credit balance");
    });

    it("names an unknown model", async () => {
      await start(() => ({ status: 404, json: { type: "error", error: { type: "not_found_error", message: "model: claude-opus-9" } } }));
      useModel("claude-opus-9");

      await expect(provider().invoke("fix this", { cwd: dir })).rejects.toThrow("Anthropic API failed: model: claude-opus-9");

      expect(printed()).toContain('"claude-opus-9"');
    });

    it("does not retry when it was told not to", async () => {
      const fake = await start(() => ({ status: 529, json: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } }));
      useModel("claude-opus-5-5");

      await expect(provider().invoke("fix this", { cwd: dir })).rejects.toThrow("Overloaded");

      expect(fake.requests).toHaveLength(1);
      expect(printed()).toContain("try again");
    });

    it("explains a failure to connect", async () => {
      const fake = await start();
      await fake.close(); // nothing listens at the address any more
      useModel("claude-opus-5-5");

      await expect(provider().invoke("fix this", { cwd: dir })).rejects.toThrow("Anthropic API failed");

      expect(printed()).toContain("Could not reach Anthropic");
    });
  });
});
