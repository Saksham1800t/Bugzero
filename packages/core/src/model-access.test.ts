import { describe, expect, it } from "vitest";
import { modelAccess, suggestedModel, SUGGESTED } from "./model-access";

describe("modelAccess", () => {
  it.each([
    ["deepseek/deepseek-chat", "OpenRouter", ["OPENROUTER_API_KEY"]],
    ["anthropic/claude-sonnet-5.5", "OpenRouter", ["OPENROUTER_API_KEY"]],
    ["claude-sonnet-5-5", "Anthropic", ["ANTHROPIC_API_KEY"]],
    ["gpt-6.2-sol", "OpenAI", ["OPENAI_API_KEY"]],
    ["gemini-3.8-flash", "Google (Gemini)", ["GEMINI_API_KEY", "GOOGLE_API_KEY"]],
    ["ollama/qwen2.5-coder:7b", "Ollama on this machine", []],
  ])("sends %s to %s, with the key names that service reads", (model, service, keyNames) => {
    expect(modelAccess(model, {})).toMatchObject({ service, keyNames });
  });

  it("says whether a key is set, and never needs one for Ollama", () => {
    expect(modelAccess("claude-sonnet-5-5", {}).keySet).toBe(false);
    expect(modelAccess("claude-sonnet-5-5", { ANTHROPIC_API_KEY: "x" }).keySet).toBe(true);
    expect(modelAccess("claude-sonnet-5-5", { ANTHROPIC_API_KEY: "  " }).keySet).toBe(false);
    expect(modelAccess("gemini-3.8-flash", { GOOGLE_API_KEY: "x" }).keySet).toBe(true);
    expect(modelAccess("ollama/llama3.2", {}).keySet).toBe(true);
  });

  it("does not return the key itself", () => {
    expect(JSON.stringify(modelAccess("claude-sonnet-5-5", { ANTHROPIC_API_KEY: "sk-secret" }))).not.toContain("sk-secret");
  });
});

describe("suggestedModel", () => {
  it("is the usual default when no key is set, or an OpenRouter key is", () => {
    expect(suggestedModel({})).toBe(SUGGESTED.openrouter);
    expect(suggestedModel({ OPENROUTER_API_KEY: "x", ANTHROPIC_API_KEY: "y" })).toBe(SUGGESTED.openrouter);
  });

  it.each([
    [{ ANTHROPIC_API_KEY: "x" }, SUGGESTED.anthropic],
    [{ OPENAI_API_KEY: "x" }, SUGGESTED.openai],
    [{ GEMINI_API_KEY: "x" }, SUGGESTED.gemini],
    [{ GOOGLE_API_KEY: "x" }, SUGGESTED.gemini],
  ])("follows the one key that is set: %j", (env, model) => {
    expect(suggestedModel(env)).toBe(model);
  });
});
