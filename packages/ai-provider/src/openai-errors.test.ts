import { describe, expect, it } from "vitest";
import type { ChatErrorContext } from "./chat-completions";
import { getOpenAIErrorHints } from "./openai-errors";

const model = "gpt-4o";
const hints = (context: Partial<ChatErrorContext>) =>
  getOpenAIErrorHints({ message: "something", model, connection: false, ...context }).join("\n");

describe("getOpenAIErrorHints", () => {
  it("points an authentication error at the key, not at OpenRouter", () => {
    const text = hints({ status: 401, message: "Incorrect API key provided" });

    expect(text).toContain("OPENAI_API_KEY");
    expect(text).not.toContain("OpenRouter");
  });

  it.each([
    { code: "insufficient_quota" },
    { code: "credit_balance_exhausted" },
    { type: "insufficient_quota" },
    { code: "project_spend_limit_exceeded" },
    { code: "organization_spend_limit_exceeded" },
    { code: "api_key_spend_limit_exceeded" },
  ])("tells a 429 with %j apart from a rate limit: the credit or spending limit is used up", (fields) => {
    const text = hints({ status: 429, message: "You exceeded your current quota", ...fields });

    expect(text).toContain("credit");
    expect(text).not.toContain("rate limiting");
  });

  it("explains an ordinary rate limit", () => {
    const text = hints({ status: 429, message: "Rate limit reached for requests", code: "rate_limit_exceeded" });

    expect(text).toContain("rate limiting");
  });

  it("explains a 403", () => {
    expect(hints({ status: 403 })).toContain("not allowed");
  });

  it.each([
    { code: "context_length_exceeded", message: "x" },
    { message: "This model's maximum context length is 128000 tokens. However, your messages resulted in 200000 tokens." },
  ])("diagnoses a prompt that is too large: %j", (fields) => {
    const text = hints({ status: 400, ...fields });

    expect(text).toContain("too large");
    expect(text).not.toContain("credit");
  });

  it.each([{ status: 404 }, { status: 400, code: "model_not_found" }])("names a model that is not found: %j", (fields) => {
    const text = hints({ message: "The model `gpt-9` does not exist or you do not have access to it.", model: "gpt-9", ...fields });

    expect(text).toContain('"gpt-9"');
    expect(text).toContain("access");
  });

  it("explains a model that does not take the reply limit, and says how to stop sending it", () => {
    const text = hints({ status: 400, message: "Unsupported parameter: 'max_completion_tokens' is not supported with this model." });

    expect(text).toContain("--max-tokens");
  });

  it.each([500, 502, 503])("says a %s is on OpenAI's side and worth retrying", (status) => {
    expect(hints({ status })).toContain("try again");
  });

  it("explains a failure to connect, and says proxies are set in the shell", () => {
    const text = hints({ connection: true, message: "connect ECONNREFUSED" });

    expect(text).toContain("Could not reach OpenAI");
    expect(text).toContain("shell");
  });

  it("has nothing to add for an error it does not know", () => {
    expect(getOpenAIErrorHints({ status: 400, message: "messages: field required", model, connection: false })).toEqual([]);
  });
});
