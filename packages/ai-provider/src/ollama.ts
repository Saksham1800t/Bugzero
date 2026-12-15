import { ChatCompletionsProvider } from "./chat-completions";
import { getOllamaErrorHints } from "./ollama-errors";

const DEFAULT_ADDRESS = "http://127.0.0.1:11434";
const DEFAULT_PORT = "11434";

/** The prefix that sends a model to Ollama: "ollama/qwen2.5-coder:7b". */
export const OLLAMA_PREFIX = "ollama/";

/**
 * Where Ollama is, from its own OLLAMA_HOST setting. Ollama accepts a bare "host:port", just a host, ":port" or
 * a full address, and the address it listens on may be 0.0.0.0, which is not somewhere to connect to.
 */
export function ollamaAddress(host: string | undefined = process.env.OLLAMA_HOST): string {
  const raw = host?.trim();
  if (!raw) return DEFAULT_ADDRESS;

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  let url: URL;
  try {
    url = new URL(hasScheme ? raw : `http://${raw.startsWith(":") ? "127.0.0.1" : ""}${raw}`);
  } catch {
    throw new Error(`OLLAMA_HOST is not an address BugZero can use: "${raw}". Use something like 127.0.0.1:11434.`);
  }
  if (!url.hostname || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new Error(`OLLAMA_HOST is not an address BugZero can use: "${raw}". Use something like 127.0.0.1:11434.`);
  }
  if (url.hostname === "0.0.0.0" || url.hostname === "[::]") url.hostname = "127.0.0.1";
  if (!hasScheme && !url.port) url.port = DEFAULT_PORT;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/**
 * A model run by Ollama on your own machine, through its OpenAI-compatible Chat Completions endpoint. It is chosen
 * with an "ollama/" prefix on the model name (the prefix is not sent) and needs no key. The address comes only from
 * the real environment: a project's .env cannot set OLLAMA_HOST (see loadProjectEnv), so a project cannot send
 * its prompts to another machine.
 */
export class OllamaProvider extends ChatCompletionsProvider {
  constructor() {
    super({
      service: "Ollama",
      url: () => `${ollamaAddress()}/v1/chat/completions`,
      requestModel: (model) => (model.startsWith(OLLAMA_PREFIX) ? model.slice(OLLAMA_PREFIX.length) : model),
      lengthField: "max_tokens",
      hints: (context) => getOllamaErrorHints(context, safeAddress()),
    });
  }
}

function safeAddress(): string {
  try {
    return ollamaAddress();
  } catch {
    return process.env.OLLAMA_HOST ?? DEFAULT_ADDRESS;
  }
}
