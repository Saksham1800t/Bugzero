// The models `bugzero vibe` and `bugzero init` offer. Checked against OpenRouter's public catalogue, and the makers'
// own model pages, on 2026-12-16. A name that has since been retired drops out of the list when the live catalogue is
// reachable; the names below are what is shown when it is not.

export interface ModelChoice {
  /** The name to put in .bugzerorc */
  id: string;
  /** What to call it in a list */
  name: string;
}

/** Models reached through OpenRouter, which needs one key for all of them. */
export const OPENROUTER_CHOICES: readonly ModelChoice[] = [
  { id: "deepseek/deepseek-chat", name: "DeepSeek V3 (Chat)" },
  { id: "deepseek/deepseek-v4-flash", name: "DeepSeek V4 Flash" },
  { id: "anthropic/claude-sonnet-5.5", name: "Claude Sonnet 5.5" },
  { id: "anthropic/claude-haiku-5.5", name: "Claude Haiku 5.5" },
  { id: "openai/gpt-6.2-sol", name: "GPT-6.2 Sol" },
  { id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash" },
  { id: "qwen/qwen3-coder", name: "Qwen3 Coder" },
  { id: "meta-llama/llama-3.3-70b-instruct", name: "Llama 3.3 70B Instruct" },
];

/** Models called directly, each with its maker's own key, or run on this machine. They are not in OpenRouter's list. */
export const DIRECT_CHOICES: readonly ModelChoice[] = [
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5, direct" },
  { id: "gpt-6.2-sol", name: "GPT-6.2 Sol, direct" },
  { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash, direct" },
  { id: "ollama/qwen2.5-coder:7b", name: "Qwen2.5 Coder 7B, on this machine (Ollama)" },
];

/**
 * What to offer. With OpenRouter's list of model ids, only the OpenRouter models still in it; without it (or if none
 * of them are in it), all of them. The direct models are always offered.
 */
export function modelChoices(liveIds?: readonly string[]): ModelChoice[] {
  const live = new Set(liveIds ?? []);
  const current = OPENROUTER_CHOICES.filter((choice) => live.has(choice.id));
  return [...(current.length > 0 ? current : OPENROUTER_CHOICES), ...DIRECT_CHOICES];
}

/** The URL of OpenRouter's public list of models. Asking for it sends no key and nothing about your project. */
export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";

/** The ids in OpenRouter's catalogue. Throws when it cannot be fetched or is not a list. */
export async function fetchLiveModelIds(
  get: (url: string) => Promise<unknown> = async (url) => (await (await import("axios")).default.get(url, { timeout: 8000 })).data
): Promise<string[]> {
  const body = (await get(OPENROUTER_MODELS_URL)) as { data?: unknown } | undefined;
  const list = body?.data;
  if (!Array.isArray(list)) throw new Error("OpenRouter's model list was not in the expected shape.");
  return list.map((model) => (model as { id?: unknown })?.id).filter((id): id is string => typeof id === "string");
}
