import { describe, expect, it } from "vitest";
import { getAnthropicErrorHints } from "./anthropic-errors";

const model = "claude-opus-5-5";
const text = (hints: string[]) => hints.join("\n");

describe("getAnthropicErrorHints", () => {
  it("points an authentication error at the key and the sign-in, not at OpenRouter", () => {
    const hints = text(getAnthropicErrorHints({ status: 401, message: "invalid x-api-key", model }));

    expect(hints).toContain("ANTHROPIC_API_KEY");
    expect(hints).toContain("ant auth login");
    expect(hints).not.toContain("OpenRouter");
  });

  it("recognises a low credit balance, which Anthropic reports as a 400", () => {
    const hints = text(
      getAnthropicErrorHints({
        status: 400,
        message: "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.",
        model,
      })
    );

    expect(hints).toContain("credit balance");
    expect(hints).toContain("platform.claude.com");
  });

  it("recognises a payment error by its status", () => {
    expect(text(getAnthropicErrorHints({ status: 402, message: "payment required", model }))).toContain("credit balance");
  });

  it("explains a permission error", () => {
    expect(text(getAnthropicErrorHints({ status: 403, message: "forbidden", model }))).toContain("not allowed");
  });

  it("names the model when it is not found, and says IDs carry no date", () => {
    const hints = text(getAnthropicErrorHints({ status: 404, message: "model: claude-opus-9", model: "claude-opus-9" }));

    expect(hints).toContain('"claude-opus-9"');
    expect(hints).toContain("claude-opus-5-5");
    expect(hints).toContain("no date");
  });

  it.each(["prompt is too long: 250000 tokens > 200000 maximum", "input length and `max_tokens` exceed context limit"])(
    "diagnoses a context-length error: %s",
    (message) => {
      const hints = text(getAnthropicErrorHints({ status: 400, message, model }));

      expect(hints).toContain("too large");
      expect(hints).not.toContain("credit");
    }
  );

  it("diagnoses a request that is too large for the API", () => {
    expect(text(getAnthropicErrorHints({ status: 413, message: "request_too_large", model }))).toContain("too large");
  });

  it("diagnoses a reply limit the model cannot give, and names the way to lower it", () => {
    const hints = text(getAnthropicErrorHints({ status: 400, message: "max_tokens: 32000 > 8192, which is the maximum allowed number of output tokens for claude-3-5-haiku", model }));

    expect(hints).toContain("--max-tokens");
  });

  it("explains rate limits", () => {
    expect(text(getAnthropicErrorHints({ status: 429, message: "rate_limit_error", model }))).toContain("rate limiting");
  });

  it.each([500, 503, 529])("says a %s is on Anthropic's side and worth retrying", (status) => {
    expect(text(getAnthropicErrorHints({ status, message: "Overloaded", model }))).toContain("try again");
  });

  it("explains a failure to connect, and says proxies are set in the shell", () => {
    const hints = text(getAnthropicErrorHints({ message: "Connection error.", model, connection: true }));

    expect(hints).toContain("Could not reach Anthropic");
    expect(hints).toContain("shell");
  });

  it("has nothing to add for an error it does not know", () => {
    expect(getAnthropicErrorHints({ status: 400, message: "messages: field required", model })).toEqual([]);
  });
});
