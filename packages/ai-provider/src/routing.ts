import { AnthropicProvider } from "./anthropic";
import { resolveModel } from "./model";
import { OpenAIProvider } from "./openai";
import { OpenRouterProvider } from "./openrouter";
import type { AIProvider, InvokeOptions, InvokeResult } from "./provider";

export type ProviderName = "anthropic" | "openai" | "openrouter";

/** OpenAI's own names: gpt-4o, gpt-5.5, chatgpt-4o-latest, and the o-series (o1, o3-mini, o4-mini). */
const OPENAI_MODEL = /^(?:gpt-|chatgpt-|o\d)/;

/**
 * Which service answers for a model. OpenRouter names a model "maker/model", always with a slash, while
 * Anthropic's and OpenAI's own names have none ("claude-opus-5-5", "gpt-4o"), so such a model written without a
 * slash goes straight to its maker and "anthropic/claude-opus-5-5" or "openai/gpt-4o" stays on OpenRouter.
 * Everything else is OpenRouter's.
 */
export function providerFor(model: string): ProviderName {
  if (model.includes("/")) return "openrouter";
  if (model.startsWith("claude-")) return "anthropic";
  return OPENAI_MODEL.test(model) ? "openai" : "openrouter";
}

export interface Providers {
  anthropic?: AIProvider;
  openai?: AIProvider;
  openrouter?: AIProvider;
}

/**
 * The provider BugZero uses: it reads the model from the project's .bugzerorc on each request and hands the
 * request to the service that model belongs to. `providers` is for tests; each service is set up on first use.
 */
export function createProvider(providers: Providers = {}): AIProvider {
  let anthropic = providers.anthropic;
  let openai = providers.openai;
  let openrouter = providers.openrouter;

  return {
    invoke(prompt: string, options?: InvokeOptions): Promise<InvokeResult> {
      const service = providerFor(resolveModel(options?.cwd));
      if (service === "anthropic") {
        anthropic ??= new AnthropicProvider();
        return anthropic.invoke(prompt, options);
      }
      if (service === "openai") {
        openai ??= new OpenAIProvider();
        return openai.invoke(prompt, options);
      }
      openrouter ??= new OpenRouterProvider();
      return openrouter.invoke(prompt, options);
    },
  };
}
