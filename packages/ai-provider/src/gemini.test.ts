import axios from "axios";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeGemini, type FakeGemini, type FakeGeminiReply } from "./fake-gemini";
import { GeminiProvider } from "./gemini";

// Details that are Gemini's own. What every provider shares is checked in contract.test.ts.
describe("GeminiProvider", () => {
  let dir: string;
  let server: FakeGemini | undefined;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  const NAMES = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GEMINI_BASE_URL"];
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-gemini-test-"));
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "gemini-2.5-flash" }));
    for (const name of NAMES) {
      saved.set(name, process.env[name]);
      delete process.env[name];
    }
    process.env.GEMINI_API_KEY = "test-key";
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

  async function start(respond: (index: number) => FakeGeminiReply = () => ({ text: "fixed!" })) {
    server = await startFakeGemini((_request, index) => respond(index));
    process.env.GEMINI_BASE_URL = server.url;
    return server;
  }
  const printed = () => consoleErrorSpy.mock.calls.map((call) => call.join(" ")).join("\n");

  it("posts to models/<model>:generateContent under GEMINI_BASE_URL, which a gateway can set", async () => {
    const fake = await start();

    await new GeminiProvider().invoke("fix this", { cwd: dir });

    expect(fake.requests[0].method).toBe("POST");
    expect(fake.requests[0].url).toBe("/v1beta/models/gemini-2.5-flash:generateContent");
  });

  it("ignores a trailing slash in the address, and a models/ prefix on the model", async () => {
    const fake = await start();
    process.env.GEMINI_BASE_URL = `${fake.url}/`;
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "models/gemini-2.5-pro" }));

    const result = await new GeminiProvider().invoke("fix this", { cwd: dir });

    expect(fake.requests[0].url).toBe("/v1beta/models/gemini-2.5-pro:generateContent");
    expect(result.model).toBe("models/gemini-2.5-pro");
  });

  it("goes to generativelanguage.googleapis.com when nothing else is set", async () => {
    const post = vi.spyOn(axios, "post").mockResolvedValue({ data: { candidates: [{ content: { parts: [{ text: "ok" }] } }] } });

    await new GeminiProvider().invoke("fix this", { cwd: dir });

    expect(post.mock.calls[0][0]).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent");
  });

  it("sends the key in a header, never in the address, where it would end up in logs", async () => {
    const fake = await start();

    await new GeminiProvider().invoke("fix this", { cwd: dir });

    expect(fake.requests[0].headers["x-goog-api-key"]).toBe("test-key");
    expect(fake.requests[0].url).not.toContain("test-key");
    expect(fake.requests[0].url).not.toContain("key=");
  });

  it("takes GOOGLE_API_KEY when GEMINI_API_KEY is not set, and prefers GEMINI_API_KEY when both are", async () => {
    const fake = await start();
    delete process.env.GEMINI_API_KEY;
    process.env.GOOGLE_API_KEY = "google-key";
    await new GeminiProvider().invoke("fix this", { cwd: dir });
    process.env.GEMINI_API_KEY = "gemini-key";
    await new GeminiProvider().invoke("fix this", { cwd: dir });

    expect(fake.requests.map((request) => request.headers["x-goog-api-key"])).toEqual(["google-key", "gemini-key"]);
  });

  it("sends the prompt as one user turn, and no reply limit or thinking settings when none is asked for", async () => {
    const fake = await start();

    await new GeminiProvider().invoke("fix this", { cwd: dir });

    expect(fake.requests[0].body).toEqual({ contents: [{ role: "user", parts: [{ text: "fix this" }] }] });
  });

  it("asks for the reply limit as generationConfig.maxOutputTokens", async () => {
    const fake = await start();

    await new GeminiProvider().invoke("fix this", { cwd: dir, maxTokens: 900 });

    expect(fake.requests[0].body.generationConfig).toEqual({ maxOutputTokens: 900 });
  });

  it("returns only the answer, leaving out parts that are thinking summaries", async () => {
    await start(() => ({ thoughts: ["Let me think about this."], text: "the answer" }));

    const result = await new GeminiProvider().invoke("fix this", { cwd: dir });

    expect(result.content).toBe("the answer");
  });

  it("joins an answer that comes in several parts", async () => {
    const post = vi.spyOn(axios, "post").mockResolvedValue({ data: { candidates: [{ content: { parts: [{ text: "part one, " }, { text: "part two" }] } }] } });

    const result = await new GeminiProvider().invoke("fix this", { cwd: dir });

    expect(result.content).toBe("part one, part two");
  });

  it("counts thinking tokens as completion tokens, since they are billed and use up the reply limit", async () => {
    await start(() => ({ promptTokens: 100, candidateTokens: 20, thoughtTokens: 300 }));

    const result = await new GeminiProvider().invoke("fix this", { cwd: dir });

    expect(result.usage).toEqual({ prompt_tokens: 100, completion_tokens: 320, total_tokens: 420 });
  });

  it("reports no usage when the service sends none", async () => {
    vi.spyOn(axios, "post").mockResolvedValue({ data: { candidates: [{ content: { parts: [{ text: "ok" }] } }] } });

    const result = await new GeminiProvider().invoke("fix this", { cwd: dir });

    expect(result.usage).toBeUndefined();
  });

  it("treats a reply stopped at the limit with no answer text, because thinking used it up, as cut off, not as an error", async () => {
    await start(() => ({ thoughts: ["thinking..."], finishReason: "MAX_TOKENS" }));

    const result = await new GeminiProvider().invoke("fix this", { cwd: dir, maxTokens: 50 });

    expect(result.content).toBe("");
    expect(result.truncated).toBe(true);
  });

  it("treats CONTINUATION, a reply that hit a per-request limit, as cut off", async () => {
    await start(() => ({ text: "half", finishReason: "CONTINUATION" }));

    expect((await new GeminiProvider().invoke("fix this", { cwd: dir })).truncated).toBe(true);
  });

  it.each(["SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST"])("stops, naming the reason, when a reply is cut short for %s with no text", async (finishReason) => {
    await start(() => ({ finishReason }));

    await expect(new GeminiProvider().invoke("fix this", { cwd: dir })).rejects.toThrow(`Gemini API failed: Gemini stopped without an answer (${finishReason}).`);
  });

  it("keeps the text it has, and marks it cut off, when a reply stops for another reason part way", async () => {
    await start(() => ({ text: "partial", finishReason: "SAFETY" }));

    const result = await new GeminiProvider().invoke("fix this", { cwd: dir });

    expect(result.content).toBe("partial");
    expect(result.truncated).toBe(true);
  });

  it("stops, naming the reason, when the prompt itself was blocked", async () => {
    await start(() => ({ blockReason: "PROHIBITED_CONTENT" }));

    await expect(new GeminiProvider().invoke("fix this", { cwd: dir })).rejects.toThrow("Gemini API failed: Gemini blocked this prompt (PROHIBITED_CONTENT).");
  });

  it("reads the classic error body, with a numeric code and a status", async () => {
    await start(() => ({ status: 429, json: { error: { code: 429, message: "Quota exceeded for metric", status: "RESOURCE_EXHAUSTED" } } }));

    await expect(new GeminiProvider().invoke("fix this", { cwd: dir })).rejects.toThrow("Gemini API failed: Quota exceeded for metric");

    expect(printed()).toContain("a limit was reached");
  });

  it("reads the error body Google's pages describe, with a string code", async () => {
    await start(() => ({ status: 429, json: { error: { code: "quota_exceeded", message: "Daily quota used" } } }));

    await expect(new GeminiProvider().invoke("fix this", { cwd: dir })).rejects.toThrow("Gemini API failed: Daily quota used");

    expect(printed()).toContain("midnight Pacific");
  });

  it("recognises a bad key reported as a 400, and names the key", async () => {
    await start(() => ({ status: 400, json: { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } } }));

    await expect(new GeminiProvider().invoke("fix this", { cwd: dir })).rejects.toThrow("Gemini API failed");

    expect(printed()).toContain("GEMINI_API_KEY");
  });

  it("explains a failure to connect", async () => {
    const fake = await start();
    await fake.close(); // nothing listens at the address any more

    await expect(new GeminiProvider().invoke("fix this", { cwd: dir })).rejects.toThrow("Gemini API failed");

    expect(printed()).toContain("Could not reach Gemini");
  });

  it("says in the missing-key message that GOOGLE_API_KEY works too", async () => {
    delete process.env.GEMINI_API_KEY;
    await start();

    await expect(new GeminiProvider().invoke("fix this", { cwd: dir })).rejects.toThrow("Missing GEMINI_API_KEY environment variable.");

    expect(printed()).toContain("GOOGLE_API_KEY");
  });
});
