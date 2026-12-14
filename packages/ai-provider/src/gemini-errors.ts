import type { ChatErrorContext } from "./chat-completions";

const KEY_PATTERN = /API key not valid|API_KEY_INVALID|key is missing, invalid, or expired|API key expired/i;
const LEAKED_PATTERN = /leaked/i;
const MODEL_PATTERN = /models\/\S+ is not found|is not found for API version|model.{0,60}not found/i;
const CONTEXT_PATTERN = /input token count|maximum number of tokens|exceeds the (?:maximum|token)|context (?:length|window)|too many tokens/i;
const PRECONDITION_PATTERN = /location is not supported|FAILED_PRECONDITION|billing/i;
const REPLY_LIMIT_PATTERN = /max_output_tokens|maxOutputTokens/i;

/**
 * Turns a Gemini failure into actionable follow-up lines. Google's pages describe the error body in two ways (a
 * numeric `code` with a `status` such as "INVALID_ARGUMENT", and a string `code` such as "quota_exceeded"), and a
 * bad key has been reported as both a 400 and a 401, so this reads the message as well as the status and code.
 */
export function getGeminiErrorHints({ status, code, message, model, connection }: ChatErrorContext): string[] {
  if (connection) {
    return [
      "👉 Could not reach Gemini. Check your internet connection.",
      "   If you use a proxy, set it in your shell (a project's .env cannot set one), and set GEMINI_BASE_URL there if you use a gateway.",
    ];
  }

  if (status === 403 && LEAKED_PATTERN.test(message)) {
    return ["👉 Google has blocked this API key because it was reported as leaked.", "   Create a new key in Google AI Studio and set it as GEMINI_API_KEY."];
  }

  if (status === 401 || code === "authentication" || KEY_PATTERN.test(message)) {
    return ["👉 Please check that your GEMINI_API_KEY (or GOOGLE_API_KEY) is correct, active and not expired."];
  }

  if (status === 403) {
    return [
      `👉 Your key is not allowed to use "${model}", or its project is restricted.`,
      "   Check the key's project and permissions in Google AI Studio, or choose another model.",
    ];
  }

  if (status === 402 || code === "payment_required") {
    return ["👉 Your Gemini API prepaid credit has run out. Add credit in Google AI Studio and try again."];
  }

  if (status === 429) {
    const lines = [
      "👉 Gemini is refusing these requests because a limit was reached: requests or tokens per minute, requests per day, or a spending limit.",
      "   Limits are per project, not per key, and the free tier's are low. Wait a moment, or enable billing for higher limits.",
    ];
    if (code === "quota_exceeded") lines.push("   A daily quota resets at midnight Pacific time.");
    return lines;
  }

  if (status === 404 || code === "model_not_found" || MODEL_PATTERN.test(message)) {
    return [`👉 The model "${model}" was not found. Check the spelling in .bugzerorc, and that your key can use it.`];
  }

  if (CONTEXT_PATTERN.test(message)) {
    return [
      `👉 The prompt was too large for "${model}".`,
      "   Try again on a smaller failing scope, or choose a model with a larger context window.",
    ];
  }

  if (REPLY_LIMIT_PATTERN.test(message)) {
    return [
      `👉 "${model}" does not accept the reply limit BugZero sends.`,
      "   Run without --max-tokens (and remove maxTokens from .bugzerorc), or choose another model.",
    ];
  }

  if (status === 400 && PRECONDITION_PATTERN.test(message)) {
    return [
      "👉 Gemini is not available for this key as things stand, for example in your region on the free tier.",
      "   Enable billing for the key's project in Google AI Studio, or use the model through OpenRouter.",
    ];
  }

  if (status !== undefined && status >= 500) {
    return ["👉 Gemini could not answer right now. Wait a moment and try again."];
  }

  return [];
}
