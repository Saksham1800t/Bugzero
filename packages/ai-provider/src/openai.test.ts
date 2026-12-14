import axios from "axios";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeChat, type FakeChat, type FakeChatReply } from "./fake-chat";
import { OpenAIProvider } from "./openai";

// Details that are OpenAI's own. What every provider shares is checked in contract.test.ts.
describe("OpenAIProvider", () => {
  let dir: string;
  let server: FakeChat | undefined;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-openai-test-"));
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "gpt-4o" }));
    for (const name of ["OPENAI_API_KEY", "OPENAI_BASE_URL"]) {
      saved.set(name, process.env[name]);
      delete process.env[name];
    }
    process.env.OPENAI_API_KEY = "test-key";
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
    process.env.OPENAI_BASE_URL = `${server.url}/v1`;
    return server;
  }
  const printed = () => consoleErrorSpy.mock.calls.map((call) => call.join(" ")).join("\n");

  it("posts to chat/completions under the address in OPENAI_BASE_URL, which a gateway can set", async () => {
    const fake = await start();

    await new OpenAIProvider().invoke("fix this", { cwd: dir });

    expect(fake.requests[0].method).toBe("POST");
    expect(fake.requests[0].url).toBe("/v1/chat/completions");
  });

  it("ignores a trailing slash in the address", async () => {
    const fake = await start();
    process.env.OPENAI_BASE_URL = `${fake.url}/v1/`;

    await new OpenAIProvider().invoke("fix this", { cwd: dir });

    expect(fake.requests[0].url).toBe("/v1/chat/completions");
  });

  it("goes to api.openai.com when nothing else is set", async () => {
    const post = vi.spyOn(axios, "post").mockResolvedValue({ data: { choices: [{ message: { content: "ok" } }] } });

    await new OpenAIProvider().invoke("fix this", { cwd: dir });

    expect(post.mock.calls[0][0]).toBe("https://api.openai.com/v1/chat/completions");
  });

  it("asks for the reply limit as max_completion_tokens, never max_tokens, which reasoning models reject", async () => {
    const fake = await start();

    await new OpenAIProvider().invoke("fix this", { cwd: dir, maxTokens: 900 });

    expect(fake.requests[0].body.max_completion_tokens).toBe(900);
    expect(fake.requests[0].body).not.toHaveProperty("max_tokens");
  });

  it("sends no reply limit, and no sampling settings, when none is asked for", async () => {
    const fake = await start();

    await new OpenAIProvider().invoke("fix this", { cwd: dir });

    expect(Object.keys(fake.requests[0].body).sort()).toEqual(["messages", "model"]);
  });

  it("stops, and says so, when the model declines instead of answering", async () => {
    await start(() => ({ text: null, refusal: "I can't help with that." }));

    await expect(new OpenAIProvider().invoke("fix this", { cwd: dir })).rejects.toThrow("OpenAI API failed: The model declined this request: I can't help with that.");
  });

  it("tells an account out of credit apart from a rate limit", async () => {
    await start(() => ({
      status: 429,
      json: { error: { message: "You exceeded your current quota.", type: "insufficient_quota", code: "insufficient_quota" } },
    }));

    await expect(new OpenAIProvider().invoke("fix this", { cwd: dir })).rejects.toThrow("OpenAI API failed: You exceeded your current quota.");

    expect(printed()).toContain("no credit left");
    expect(printed()).not.toContain("rate limiting");
  });

  it("names a model that does not exist", async () => {
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: "gpt-9" }));
    await start(() => ({
      status: 404,
      json: { error: { message: "The model `gpt-9` does not exist or you do not have access to it.", type: "invalid_request_error", code: "model_not_found" } },
    }));

    await expect(new OpenAIProvider().invoke("fix this", { cwd: dir })).rejects.toThrow("OpenAI API failed");

    expect(printed()).toContain('"gpt-9"');
  });

  it("explains a failure to connect", async () => {
    const fake = await start();
    await fake.close(); // nothing listens at the address any more

    await expect(new OpenAIProvider().invoke("fix this", { cwd: dir })).rejects.toThrow("OpenAI API failed");

    expect(printed()).toContain("Could not reach OpenAI");
  });
});
