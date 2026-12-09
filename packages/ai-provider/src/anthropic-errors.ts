export interface AnthropicErrorContext {
  /** HTTP status of the failed request, when there was a response */
  status?: number;
  /** The most specific error message available */
  message: string;
  /** The model the request was made with */
  model: string;
  /** True when no response came at all (the network, a proxy or DNS failed, or the request timed out) */
  connection?: boolean;
}

const CREDITS_PATTERN = /credit balance|purchase credits|plans & billing/i;
const CONTEXT_PATTERN = /prompt is too long|too many tokens|exceed(?:s|ed)? (?:the )?context|context (?:window|limit|length)/i;
const OUTPUT_LIMIT_PATTERN = /max_tokens/i;

/**
 * Turns an Anthropic failure into actionable follow-up lines. Each case is matched on its HTTP status or on
 * specific phrases. Anthropic reports a low credit balance as a 400, so the status alone cannot decide that.
 */
export function getAnthropicErrorHints({ status, message, model, connection }: AnthropicErrorContext): string[] {
  if (connection) {
    return [
      "👉 Could not reach Anthropic. Check your internet connection.",
      "   If you use a proxy, set it in your shell (a project's .env cannot set one), and set ANTHROPIC_BASE_URL there if you use a gateway.",
    ];
  }

  if (status === 401) {
    return [
      "👉 Please check that your ANTHROPIC_API_KEY is correct and active, or sign in with 'ant auth login'.",
    ];
  }

  if (status === 402 || CREDITS_PATTERN.test(message)) {
    return [
      "👉 Your Anthropic credit balance is too low for this request.",
      "   Add credits under Plans & Billing in the Anthropic Console (platform.claude.com).",
    ];
  }

  if (status === 403) {
    return [
      `👉 Your key is not allowed to use "${model}" (or it belongs to a workspace that cannot).`,
      "   Check the key's permissions in the Anthropic Console, or choose another model.",
    ];
  }

  if (status === 404) {
    return [
      `👉 The model "${model}" was not found. Check the spelling in .bugzerorc.`,
      '   Anthropic model IDs have no date on the end, for example "claude-opus-5-5".',
    ];
  }

  if (status === 413 || CONTEXT_PATTERN.test(message)) {
    return [
      `👉 The prompt was too large for "${model}".`,
      "   Try again on a smaller failing scope, or choose a model with a larger context window.",
    ];
  }

  if (OUTPUT_LIMIT_PATTERN.test(message) && status === 400) {
    return [
      `👉 "${model}" cannot write a reply as long as BugZero asked for.`,
      "   Ask for a shorter one with --max-tokens, or choose a newer model.",
    ];
  }

  if (status === 429) {
    return [
      "👉 Anthropic is rate limiting these requests. Wait a moment and try again.",
      "   Higher usage tiers raise the limits; see your account in the Anthropic Console.",
    ];
  }

  if (status !== undefined && status >= 500) {
    return ["👉 Anthropic could not answer right now (it may be overloaded). Wait a moment and try again."];
  }

  return [];
}
