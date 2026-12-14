import type { ChatErrorContext } from "./chat-completions";

const OUT_OF_CREDIT_CODES = new Set([
  "insufficient_quota",
  "credit_balance_exhausted",
  "project_spend_limit_exceeded",
  "organization_spend_limit_exceeded",
  "api_key_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
]);
const CONTEXT_PATTERN = /maximum context length|context length|context window|too many tokens|reduce the length|string too long/i;
const MODEL_PATTERN = /model.{0,60}(does not exist|not found|do not have access)/i;
const REPLY_LIMIT_PATTERN = /max_tokens|max_completion_tokens/i;

/**
 * Turns an OpenAI failure into actionable follow-up lines. A 429 can mean either a rate limit or an account that
 * is out of credit or over a spending limit, so the error code decides it, not the status alone.
 */
export function getOpenAIErrorHints({ status, code, type, message, model, connection }: ChatErrorContext): string[] {
  if (connection) {
    return [
      "👉 Could not reach OpenAI. Check your internet connection.",
      "   If you use a proxy, set it in your shell (a project's .env cannot set one), and set OPENAI_BASE_URL there if you use a gateway.",
    ];
  }

  if (status === 401) {
    return ["👉 Please check that your OPENAI_API_KEY is correct and active."];
  }

  if (status === 429 && ((code !== undefined && OUT_OF_CREDIT_CODES.has(code)) || type === "insufficient_quota")) {
    return [
      "👉 Your OpenAI account has no credit left, or has reached a spending limit.",
      "   Add credit or raise the limit in the billing settings of your OpenAI account.",
    ];
  }

  if (status === 429) {
    return [
      "👉 OpenAI is rate limiting these requests. Wait a moment and try again.",
      "   The limits depend on your account's usage tier, which rises as you spend.",
    ];
  }

  if (status === 403) {
    return [
      `👉 Your key is not allowed to use "${model}", or OpenAI is not available where you are.`,
      "   Check the key's project and permissions in your OpenAI account, or choose another model.",
    ];
  }

  if (code === "context_length_exceeded" || CONTEXT_PATTERN.test(message)) {
    return [
      `👉 The prompt was too large for "${model}".`,
      "   Try again on a smaller failing scope, or choose a model with a larger context window.",
    ];
  }

  if (status === 404 || code === "model_not_found" || MODEL_PATTERN.test(message)) {
    return [
      `👉 The model "${model}" was not found, or your account has no access to it. Check the spelling in .bugzerorc.`,
      "   Some models are open only to accounts that have reached a usage tier.",
    ];
  }

  if (status === 400 && REPLY_LIMIT_PATTERN.test(message)) {
    return [
      `👉 "${model}" does not accept the reply limit BugZero sends.`,
      "   Run without --max-tokens (and remove maxTokens from .bugzerorc), or choose another model.",
    ];
  }

  if (status !== undefined && status >= 500) {
    return ["👉 OpenAI could not answer right now. Wait a moment and try again."];
  }

  return [];
}
