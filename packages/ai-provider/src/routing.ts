import { AnthropicProvider } from "./anthropic";
import { resolveModel } from "./model";
import { OpenRouterProvider } from "./openrouter";
import type { AIProvider, InvokeOptions, InvokeResult } from "./provider";

export type ProviderName = "anthropic" | "openrouter";

/**
 * Which service answers for a model. OpenRouter names a model "maker/model", always with a slash, while
 * Anthropic's own names have none ("claude-opus-5-5"), so a Claude model written without a slash goes straight
 * to Anthropic and "anthropic/claude-opus-5-5" stays on OpenRouter. Everything else is OpenRouter's.
 */
export function providerFor(model: string): ProviderName {
  return model.startsWith("claude-") && !model.includes("/") ? "anthropic" : "openrouter";
}

export interface Providers {
  anthropic?: AIProvider;
  openrouter?: AIProvider;
}

/**
 * The provider BugZero uses: it reads the model from the project's .bugzerorc on each request and hands the
 * request to the service that model belongs to. `providers` is for tests; each service is set up on first use.
 */
export function createProvider(providers: Providers = {}): AIProvider {
  let anthropic = providers.anthropic;
  let openrouter = providers.openrouter;

  return {
    invoke(prompt: string, options?: InvokeOptions): Promise<InvokeResult> {
      if (providerFor(resolveModel(options?.cwd)) === "anthropic") {
        anthropic ??= new AnthropicProvider();
        return anthropic.invoke(prompt, options);
      }
      openrouter ??= new OpenRouterProvider();
      return openrouter.invoke(prompt, options);
    },
  };
}
