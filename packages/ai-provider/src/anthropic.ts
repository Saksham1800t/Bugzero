import Anthropic from "@anthropic-ai/sdk";
import { getAnthropicErrorHints } from "./anthropic-errors";
import { modelFor } from "./model";
import { AIProvider, InvokeOptions, InvokeResult } from "./provider";

/** The longest reply asked for when the run sets no limit. Replies are streamed, so a long one cannot time out. */
const DEFAULT_MAX_TOKENS = 32_000;

/**
 * Models that can have a refused request answered by a substitute model, on Anthropic's side, within the same
 * call. For the others a declined request stays declined, and the parameter could be rejected.
 */
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

const DEFAULT_BASE_URL = "https://api.anthropic.com";

export interface AnthropicProviderOptions {
  /** How many times the SDK retries a request that failed in a way that may pass (default 2) */
  maxRetries?: number;
}

/** Anthropic's Messages API, called directly with the official SDK. */
export class AnthropicProvider implements AIProvider {
  constructor(private readonly settings: AnthropicProviderOptions = {}) {}

  async invoke(prompt: string, options?: InvokeOptions): Promise<InvokeResult> {
    const model = modelFor(options);

    // The address is always given, so that nothing but the real environment can change it. A project's .env
    // cannot set ANTHROPIC_BASE_URL (see loadProjectEnv), and a profile file cannot either.
    const client = new Anthropic({
      baseURL: process.env.ANTHROPIC_BASE_URL || DEFAULT_BASE_URL,
      maxRetries: this.settings.maxRetries,
    });
    const request = {
      model,
      max_tokens: options?.maxTokens ?? DEFAULT_MAX_TOKENS,
      messages: [{ role: "user" as const, content: prompt }],
    };

    try {
      // thinking, effort and sampling are left out on purpose: each current model's own defaults apply, and
      // none of them is a setting that some model rejects.
      const message = FALLBACK_MODELS.has(model)
        ? await client.beta.messages.stream({ ...request, betas: [FALLBACK_BETA], fallbacks: "default" }).finalMessage()
        : await client.messages.stream(request).finalMessage();

      if (message.stop_reason === "refusal") {
        const category = message.stop_details?.category ?? "none given";
        console.error(`\n❌ [BugZero] Claude declined this request (category: ${category}).`);
        console.error("👉 Try again, or choose another model with 'bugzero vibe'.\n");
        throw new Error(`Claude declined this request (category: ${category}).`);
      }

      const usage = message.usage;
      const promptTokens = usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
      return {
        content: (message.content as Array<{ type: string; text?: string }>).map((block) => (block.type === "text" ? (block.text ?? "") : "")).join(""),
        model: message.model || model,
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: usage.output_tokens,
          total_tokens: promptTokens + usage.output_tokens,
        },
        ...(message.stop_reason === "max_tokens" ? { truncated: true } : {}),
      };
    } catch (error: any) {
      if (error?.message?.startsWith("Claude declined")) throw error;

      if (error instanceof Anthropic.CredentialsError) {
        console.error(`\n❌ [BugZero] Error: no Anthropic credentials found for the model "${model}".`);
        console.error(`👉 Please configure one of the following:`);
        console.error(`   - Set ANTHROPIC_API_KEY (macOS/Linux: export ANTHROPIC_API_KEY="your_key_here")`);
        console.error(`   - On Windows (PowerShell): $env:ANTHROPIC_API_KEY="your_key_here"`);
        console.error(`   - Or add ANTHROPIC_API_KEY=your_key_here to a .env file at the root of the project you are fixing`);
        console.error(`   - Or sign in with 'ant auth login'\n`);
        throw new Error("Missing Anthropic credentials.", { cause: error });
      }

      const msg: string = error?.error?.error?.message ?? error?.message ?? String(error);
      console.error(`\n❌ [BugZero] Anthropic API Error: ${msg}`);
      const hints = getAnthropicErrorHints({
        status: error instanceof Anthropic.APIError ? error.status : undefined,
        message: msg,
        model,
        connection: error instanceof Anthropic.APIConnectionError,
      });
      for (const line of hints) console.error(line);
      if (hints.length > 0) console.error();

      throw new Error(`Anthropic API failed: ${msg}`, { cause: error });
    }
  }
}
