import { providerFor, type ProviderName } from "@opspilot/ai-provider";

export interface ModelAccess {
  /** The service that answers for the model, as a person knows it */
  service: string;
  /** The environment variables a key can be read from, most preferred first. Empty when no key is needed. */
  keyNames: string[];
  /** Whether a key the model needs is already set. Always true when none is needed. */
  keySet: boolean;
}

const SERVICES: Record<ProviderName, { service: string; keyNames: string[] }> = {
  anthropic: { service: "Anthropic", keyNames: ["ANTHROPIC_API_KEY"] },
  gemini: { service: "Google (Gemini)", keyNames: ["GEMINI_API_KEY", "GOOGLE_API_KEY"] },
  ollama: { service: "Ollama on this machine", keyNames: [] },
  openai: { service: "OpenAI", keyNames: ["OPENAI_API_KEY"] },
  openrouter: { service: "OpenRouter", keyNames: ["OPENROUTER_API_KEY"] },
};

/** Which service a model name goes to, which key it needs, and whether that key is set. Reads no key's value. */
export function modelAccess(model: string, env: NodeJS.ProcessEnv = process.env): ModelAccess {
  const { service, keyNames } = SERVICES[providerFor(model)];
  const keySet = keyNames.length === 0 || keyNames.some((name) => (env[name] ?? "").trim() !== "");
  return { service, keyNames: [...keyNames], keySet };
}

/**
 * The model to suggest to someone who has not chosen: the usual default through OpenRouter, unless the only key
 * they have set is another service's, in which case a model from that service so the first run works.
 */
export function suggestedModel(env: NodeJS.ProcessEnv = process.env): string {
  const set = (...names: string[]) => names.some((name) => (env[name] ?? "").trim() !== "");
  if (set("OPENROUTER_API_KEY")) return SUGGESTED.openrouter;
  if (set("ANTHROPIC_API_KEY")) return SUGGESTED.anthropic;
  if (set("OPENAI_API_KEY")) return SUGGESTED.openai;
  if (set("GEMINI_API_KEY", "GOOGLE_API_KEY")) return SUGGESTED.gemini;
  return SUGGESTED.openrouter;
}

export const SUGGESTED = {
  openrouter: "deepseek/deepseek-chat",
  anthropic: "claude-sonnet-5-5",
  openai: "gpt-6.2-sol",
  gemini: "gemini-3.8-flash",
} as const;
