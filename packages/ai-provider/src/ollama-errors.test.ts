import { describe, expect, it } from "vitest";
import type { ChatErrorContext } from "./chat-completions";
import { getOllamaErrorHints } from "./ollama-errors";

const address = "http://127.0.0.1:11434";
const hints = (context: Partial<ChatErrorContext>) =>
  getOllamaErrorHints({ message: "something", model: "qwen2.5-coder:7b", connection: false, ...context }, address).join("\n");

describe("getOllamaErrorHints", () => {
  it("says where it tried, that Ollama may not be running, and how to start it", () => {
    const text = hints({ connection: true, message: "connect ECONNREFUSED 127.0.0.1:11434" });

    expect(text).toContain("Could not reach Ollama at http://127.0.0.1:11434");
    expect(text).toContain("ollama serve");
  });

  it("says OLLAMA_HOST is read from the shell, not from a project's .env", () => {
    const text = hints({ connection: true });

    expect(text).toContain("OLLAMA_HOST");
    expect(text).toContain("shell");
  });

  it.each([{ status: 404 }, { status: 404, message: 'model "qwen2.5-coder:7b" not found, try pulling it first' }])(
    "tells how to download a model that is not there: %j",
    (fields) => {
      const text = hints({ message: 'model "qwen2.5-coder:7b" not found, try pulling it first', ...fields });

      expect(text).toContain("ollama pull qwen2.5-coder:7b");
    }
  );

  it("explains a model that needs more memory than the machine has", () => {
    const text = hints({ status: 500, message: "model requires more system memory (12.0 GiB) than is available (8.0 GiB)" });

    expect(text).toContain("smaller model");
  });

  it("warns that a prompt longer than the model's context may have been cut", () => {
    const text = hints({ status: 400, message: "prompt is too long for the context window" });

    expect(text).toContain("context");
    expect(text).toContain("OLLAMA_CONTEXT_LENGTH");
  });

  it("says a 500 is on the Ollama side and points to its logs", () => {
    expect(hints({ status: 500, message: "llama runner process has terminated" })).toContain("logs");
  });

  it("has nothing to add for an error it does not know", () => {
    expect(getOllamaErrorHints({ status: 400, message: "invalid message role", model: "m", connection: false }, address)).toEqual([]);
  });
});
