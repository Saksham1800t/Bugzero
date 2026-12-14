import { ChatCompletionsProvider } from "./chat-completions";
import { getErrorHints } from "./error-hints";

export interface OpenRouterProviderOptions {
  /** Where requests go. For tests; defaults to OpenRouter's own address. */
  url?: string;
}

export class OpenRouterProvider extends ChatCompletionsProvider {
  constructor(options: OpenRouterProviderOptions = {}) {
    super({
      service: "OpenRouter",
      keyName: "OPENROUTER_API_KEY",
      url: options.url ?? "https://openrouter.ai/api/v1/chat/completions",
      lengthField: "max_tokens",
      missingKeyNotes: () => {
        const notes: string[] = [];
        if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) {
          notes.push(
            `   You have an Anthropic key set. To use Anthropic directly, set "model": "claude-opus-5-5" (or another`,
            `   Claude model, written without a slash) in .bugzerorc.`
          );
        }
        if (process.env.OPENAI_API_KEY) {
          notes.push(
            `   You have an OpenAI key set. To use OpenAI directly, set "model": "gpt-..." (an OpenAI model, written`,
            `   without a slash) in .bugzerorc.`
          );
        }
        if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) {
          notes.push(
            `   You have a Gemini key set. To use Gemini directly, set "model": "gemini-..." (a Gemini model, written`,
            `   without a slash) in .bugzerorc.`
          );
        }
        return notes;
      },
      hints: ({ status, message, model }) => getErrorHints({ status, message, model }),
    });
  }
}
