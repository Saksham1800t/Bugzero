import type { ChatErrorContext } from "./chat-completions";

const MEMORY_PATTERN = /more system memory|out of memory|not enough memory|insufficient memory/i;
const CONTEXT_PATTERN = /context (?:length|window)|num_ctx|too long|truncat/i;
const NOT_FOUND_PATTERN = /model.{0,80}not found|try pulling/i;

/**
 * Follow-up lines for a failed request to Ollama. `address` is where the request went, so the message can say
 * where BugZero looked.
 */
export function getOllamaErrorHints({ status, message, model, connection }: ChatErrorContext, address: string): string[] {
  if (connection) {
    return [
      `👉 Could not reach Ollama at ${address}. Is it running? Start it with "ollama serve", or open the Ollama app.`,
      "   If it runs elsewhere, set OLLAMA_HOST in your shell (a project's .env cannot set it).",
    ];
  }

  if (status === 404 || NOT_FOUND_PATTERN.test(message)) {
    return [`👉 Ollama does not have the model "${model}". Download it with: ollama pull ${model}`];
  }

  if (MEMORY_PATTERN.test(message)) {
    return [`👉 "${model}" needs more memory than this machine has free.`, "   Close other programs, or choose a smaller model (a smaller size or a more compressed build)."];
  }

  if (CONTEXT_PATTERN.test(message)) {
    return [
      `👉 The prompt was too long for "${model}"'s context.`,
      "   Raise Ollama's context length (the OLLAMA_CONTEXT_LENGTH setting, or num_ctx in a Modelfile), or try a smaller failing scope.",
    ];
  }

  if (status !== undefined && status >= 500) {
    return ["👉 Ollama failed while answering. Its logs say why (often a model that does not fit in memory)."];
  }

  return [];
}
