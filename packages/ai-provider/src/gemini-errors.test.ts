import { describe, expect, it } from "vitest";
import type { ChatErrorContext } from "./chat-completions";
import { getGeminiErrorHints } from "./gemini-errors";

const model = "gemini-2.5-flash";
const hints = (context: Partial<ChatErrorContext>) => getGeminiErrorHints({ message: "something", model, connection: false, ...context }).join("\n");

describe("getGeminiErrorHints", () => {
  it.each([
    { status: 401, message: "The API key is missing, invalid, or expired.", code: "authentication" },
    { status: 400, message: "API key not valid. Please pass a valid API key.", code: "INVALID_ARGUMENT" },
  ])("points a bad key at the key, whichever way it is reported: %j", (fields) => {
    const text = hints(fields);

    expect(text).toContain("GEMINI_API_KEY");
    expect(text).not.toContain("OpenRouter");
  });

  it("explains a key that was reported as leaked", () => {
    const text = hints({ status: 403, message: "Your API key was reported as leaked. Please use another API key." });

    expect(text).toContain("leaked");
    expect(text).toContain("new key");
  });

  it("explains a 403 that is a permission problem", () => {
    expect(hints({ status: 403, code: "PERMISSION_DENIED", message: "Permission denied" })).toContain("not allowed");
  });

  it.each([{ status: 402 }, { status: 402, code: "payment_required" }])("explains an account out of prepaid credit: %j", (fields) => {
    expect(hints(fields)).toContain("credit");
  });

  it.each([{ code: "quota_exceeded" }, { code: "rate_limit_exceeded" }, { code: "RESOURCE_EXHAUSTED" }, {}])(
    "explains a 429 as a rate, daily or spending limit, per project: %j",
    (fields) => {
      const text = hints({ status: 429, message: "Quota exceeded", ...fields });

      expect(text).toContain("limit");
      expect(text).toContain("project");
    }
  );

  it("says a daily quota resets at midnight Pacific time", () => {
    expect(hints({ status: 429, code: "quota_exceeded" })).toContain("midnight Pacific");
  });

  it.each([{ status: 404 }, { status: 404, code: "model_not_found" }, { status: 400, message: "models/gemini-9 is not found for API version v1beta" }])(
    "names a model that is not found: %j",
    (fields) => {
      const text = hints({ message: "models/gemini-9 is not found", model: "gemini-9", ...fields });

      expect(text).toContain('"gemini-9"');
      expect(text).toContain(".bugzerorc");
    }
  );

  it("diagnoses a prompt that is too large", () => {
    const text = hints({ status: 400, message: "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576)." });

    expect(text).toContain("too large");
  });

  it("explains a region or billing precondition", () => {
    const text = hints({ status: 400, code: "FAILED_PRECONDITION", message: "User location is not supported for the API use." });

    expect(text).toContain("billing");
  });

  it("explains a reply limit the model rejects, and how to stop sending it", () => {
    expect(hints({ status: 400, message: "Invalid value at 'generation_config.max_output_tokens'" })).toContain("--max-tokens");
  });

  it.each([500, 503, 504])("says a %s is on Google's side and worth retrying", (status) => {
    expect(hints({ status })).toContain("try again");
  });

  it("explains a failure to connect, and says proxies are set in the shell", () => {
    const text = hints({ connection: true, message: "connect ECONNREFUSED" });

    expect(text).toContain("Could not reach Gemini");
    expect(text).toContain("shell");
  });

  it("has nothing to add for an error it does not know", () => {
    expect(getGeminiErrorHints({ status: 400, message: "contents is not specified", model, connection: false })).toEqual([]);
  });
});
