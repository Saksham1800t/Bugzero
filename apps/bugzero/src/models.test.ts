import { modelAccess } from "@opspilot/core";
import { describe, expect, it, vi } from "vitest";
import { DIRECT_CHOICES, fetchLiveModelIds, modelChoices, OPENROUTER_CHOICES, OPENROUTER_MODELS_URL } from "./models";

describe("the model lists", () => {
  it("send every OpenRouter name through OpenRouter, and every direct name to its own service", () => {
    for (const choice of OPENROUTER_CHOICES) expect(modelAccess(choice.id, {}).service, choice.id).toBe("OpenRouter");
    expect(DIRECT_CHOICES.map((choice) => modelAccess(choice.id, {}).service)).toEqual([
      "Anthropic",
      "OpenAI",
      "Google (Gemini)",
      "Ollama on this machine",
    ]);
  });

  it("do not repeat a model", () => {
    const ids = [...OPENROUTER_CHOICES, ...DIRECT_CHOICES].map((choice) => choice.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("no longer offer models that OpenRouter has retired", () => {
    const ids = OPENROUTER_CHOICES.map((choice) => choice.id);
    for (const retired of ["anthropic/claude-3.5-sonnet", "google/gemini-2.5-pro", "google/gemini-2.5-flash", "deepseek/deepseek-r1"]) {
      expect(ids).not.toContain(retired);
    }
  });
});

describe("modelChoices", () => {
  it("offers everything when the live list could not be fetched", () => {
    expect(modelChoices()).toEqual([...OPENROUTER_CHOICES, ...DIRECT_CHOICES]);
  });

  it("drops an OpenRouter model that the live list no longer has, and keeps the direct ones", () => {
    const live = OPENROUTER_CHOICES.map((choice) => choice.id).filter((id) => id !== "qwen/qwen3-coder");

    const ids = modelChoices(live).map((choice) => choice.id);

    expect(ids).not.toContain("qwen/qwen3-coder");
    expect(ids).toContain("deepseek/deepseek-chat");
    for (const direct of DIRECT_CHOICES) expect(ids).toContain(direct.id);
  });

  it("falls back to the whole list when the live one has none of them", () => {
    expect(modelChoices(["some/other-model"])).toEqual([...OPENROUTER_CHOICES, ...DIRECT_CHOICES]);
  });
});

describe("fetchLiveModelIds", () => {
  it("asks for OpenRouter's public list and returns its ids", async () => {
    const get = vi.fn(async () => ({ data: [{ id: "a/b" }, { id: "c/d" }, { name: "no id" }, null] }));

    expect(await fetchLiveModelIds(get)).toEqual(["a/b", "c/d"]);
    expect(get).toHaveBeenCalledWith(OPENROUTER_MODELS_URL);
  });

  it.each([[undefined], [{}], [{ data: "nope" }]])("rejects a reply that is not a list (%j)", async (body) => {
    await expect(fetchLiveModelIds(async () => body)).rejects.toThrow("expected shape");
  });

  it("passes on a failure to fetch", async () => {
    await expect(fetchLiveModelIds(async () => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
  });
});
