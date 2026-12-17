import { AnthropicProvider } from "./anthropic";
import { GeminiProvider } from "./gemini";
import { modelFor } from "./model";
import { OllamaProvider, OLLAMA_PREFIX } from "./ollama";
import { OpenAIProvider } from "./openai";
import { OpenRouterProvider } from "./openrouter";
import type { AIProvider, InvokeOptions, InvokeResult } from "./provider";

export type ProviderName = "anthropic" | "gemini" | "ollama" | "openai" | "openrouter";

/** OpenAI's own names: gpt-4o, gpt-5.5, chatgpt-4o-latest, and the o-series (o1, o3-mini, o4-mini). */
const OPENAI_MODEL = /^(?:gpt-|chatgpt-|o\d)/;

/**
 * Which service answers for a model. OpenRouter names a model "maker/model", always with a slash, while
 * the makers' own names have none ("claude-opus-5-5", "gpt-4o", "gemini-2.5-flash"), so such a model written
 * without a slash goes straight to its maker, and "anthropic/claude-opus-5-5", "openai/gpt-4o" or
 * "google/gemini-2.5-flash" stays on OpenRouter.
 * A model run by Ollama on your own machine is named "ollama/<name>": that prefix is the one slash name that is
 * not OpenRouter's. Everything else is OpenRouter's.
 */
export function providerFor(model: string): ProviderName {
  if (model.startsWith(OLLAMA_PREFIX)) return "ollama";
  if (model.includes("/")) return "openrouter";
  if (model.startsWith("claude-")) return "anthropic";
  if (model.startsWith("gemini-")) return "gemini";
  return OPENAI_MODEL.test(model) ? "openai" : "openrouter";
}

export interface Providers {
  anthropic?: AIProvider;
  gemini?: AIProvider;
  ollama?: AIProvider;
  openai?: AIProvider;
  openrouter?: AIProvider;
}

let override: AIProvider | undefined;

/**
 * Makes every provider `createProvider` has made, and will make, answer from `provider` instead of the service its
 * model belongs to, until it is called again with nothing. For the benchmark and for tests that replay recorded
 * replies; nothing on the command line or in a settings file reaches it. It is looked at on each request, so it
 * works for a provider that was made before it was set.
 */
export function overrideProvider(provider: AIProvider | undefined): void {
  override = provider;
}

/**
 * The provider BugZero uses: it reads the model from the project's .bugzerorc on each request and hands the
 * request to the service that model belongs to. `providers` is for tests; each service is set up on first use.
 */
export function createProvider(providers: Providers = {}): AIProvider {
  let anthropic = providers.anthropic;
  let gemini = providers.gemini;
  let ollama = providers.ollama;
  let openai = providers.openai;
  let openrouter = providers.openrouter;

  return {
    invoke(prompt: string, options?: InvokeOptions): Promise<InvokeResult> {
      if (override) return override.invoke(prompt, options);
      const service = providerFor(modelFor(options));
      if (service === "anthropic") {
        anthropic ??= new AnthropicProvider();
        return anthropic.invoke(prompt, options);
      }
      if (service === "gemini") {
        gemini ??= new GeminiProvider();
        return gemini.invoke(prompt, options);
      }
      if (service === "ollama") {
        ollama ??= new OllamaProvider();
        return ollama.invoke(prompt, options);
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
