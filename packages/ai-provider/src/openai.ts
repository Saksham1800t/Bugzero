import { ChatCompletionsProvider } from "./chat-completions";
import { getOpenAIErrorHints } from "./openai-errors";

const DEFAULT_BASE_URL = "https://api.openai.com/v1";

export interface OpenAIProviderOptions {
  /** Where requests go, up to and including "/v1". For tests; the shell's OPENAI_BASE_URL is used when not given. */
  baseUrl?: string;
}

/**
 * OpenAI's own Chat Completions endpoint. It asks for the reply limit with `max_completion_tokens`, which every
 * current model accepts (`max_tokens` is deprecated and the reasoning models reject it).
 */
export class OpenAIProvider extends ChatCompletionsProvider {
  constructor(options: OpenAIProviderOptions = {}) {
    // The address can come only from the real environment: a project's .env cannot set OPENAI_BASE_URL
    // (see loadProjectEnv), so a project cannot send the key somewhere else.
    const base = (options.baseUrl ?? (process.env.OPENAI_BASE_URL || DEFAULT_BASE_URL)).replace(/\/+$/, "");
    super({
      service: "OpenAI",
      keyName: "OPENAI_API_KEY",
      url: `${base}/chat/completions`,
      lengthField: "max_completion_tokens",
      hints: getOpenAIErrorHints,
    });
  }
}
