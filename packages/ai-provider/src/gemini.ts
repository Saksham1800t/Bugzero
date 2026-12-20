import axios from "axios";
import { modelFor } from "./model";
import { getGeminiErrorHints } from "./gemini-errors";
import { AIProvider, InvokeOptions, InvokeResult } from "./provider";

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com";

export interface GeminiProviderOptions {
  /** Where requests go, with no path. For tests; the shell's GEMINI_BASE_URL is used when not given. */
  baseUrl?: string;
}

/** Finish reasons that mean the reply ended at a limit, not that anything was refused. */
const LIMIT_REASONS = new Set(["MAX_TOKENS", "CONTINUATION"]);
/** Finish reasons that mean a normal end, or that say nothing. */
const NORMAL_REASONS = new Set(["STOP", "FINISH_REASON_UNSPECIFIED"]);

/**
 * Google's Gemini API, through its own generateContent method (Google recommends it over the OpenAI-compatible
 * layer for new code). It sends one user turn and asks for nothing else: no thinking settings and no sampling
 * options, so each model's own defaults apply. The reply limit, `maxOutputTokens`, counts thinking tokens too, so
 * a small one can leave no answer, which is reported as a reply that was cut off.
 */
export class GeminiProvider implements AIProvider {
  constructor(private readonly options: GeminiProviderOptions = {}) {}

  async invoke(prompt: string, options?: InvokeOptions): Promise<InvokeResult> {
    const model = modelFor(options);

    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!apiKey) {
      console.error(`\n❌ [BugZero] Error: GEMINI_API_KEY environment variable is not set.`);
      console.error(`👉 Please configure it using one of the following methods:`);
      console.error(`   - On macOS/Linux: export GEMINI_API_KEY="your_gemini_api_key_here"`);
      console.error(`   - On Windows (PowerShell): $env:GEMINI_API_KEY="your_gemini_api_key_here"`);
      console.error(`   - Or add it to a .env file at the root of the project you are fixing:`);
      console.error(`     GEMINI_API_KEY=your_gemini_api_key_here`);
      console.error(`   GOOGLE_API_KEY works too, if GEMINI_API_KEY is not set.`);
      console.error();
      throw new Error("Missing GEMINI_API_KEY environment variable.");
    }

    // The address can come only from the real environment: a project's .env cannot set GEMINI_BASE_URL
    // (see loadProjectEnv), so a project cannot send the key somewhere else.
    const base = (this.options.baseUrl ?? (process.env.GEMINI_BASE_URL || DEFAULT_BASE_URL)).replace(/\/+$/, "");
    const modelId = encodeURIComponent(model.replace(/^models\//, ""));

    try {
      const response = await axios.post(
        `${base}/v1beta/models/${modelId}:generateContent`,
        {
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          ...(options?.maxTokens !== undefined ? { generationConfig: { maxOutputTokens: options.maxTokens } } : {}),
        },
        {
          // In a header, not the address: an address ends up in logs and error messages.
          headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
        }
      );

      const data = response.data ?? {};
      const blocked = data.promptFeedback?.blockReason;
      const candidate = data.candidates?.[0];
      if (!candidate) {
        throw new Error(blocked ? `Gemini blocked this prompt (${blocked}).` : "Gemini returned no answer.");
      }

      // Parts marked as thoughts are the model's own summary of its thinking, not the answer.
      const parts: Array<{ text?: string; thought?: boolean }> = candidate.content?.parts ?? [];
      const content = parts
        .filter((part) => !part.thought && typeof part.text === "string")
        .map((part) => part.text)
        .join("");

      const reason: string | undefined = candidate.finishReason;
      const refused = reason !== undefined && !NORMAL_REASONS.has(reason) && !LIMIT_REASONS.has(reason);
      if (refused && content === "") {
        throw new Error(`Gemini stopped without an answer (${reason}).`);
      }

      const usage = data.usageMetadata;
      return {
        content,
        model,
        usage: usage ? toUsage(usage) : undefined,
        ...(reason !== undefined && (LIMIT_REASONS.has(reason) || refused) ? { truncated: true } : {}),
      };
    } catch (error: any) {
      let msg = error.message;
      if (error.response?.data?.error?.message) {
        msg = error.response.data.error.message;
      } else if (error.response?.data?.message) {
        msg = error.response.data.message;
      }

      console.error(`\n❌ [BugZero] Gemini API Error: ${msg}`);
      const body = error.response?.data?.error;
      const hints = getGeminiErrorHints({
        status: error.response?.status,
        // Either the string code Google's pages describe, or the classic status ("RESOURCE_EXHAUSTED")
        code: typeof body?.code === "string" ? body.code : typeof body?.status === "string" ? body.status : undefined,
        message: msg,
        model,
        connection: Boolean(error.isAxiosError) && error.response === undefined,
      });
      for (const line of hints) console.error(line);
      if (hints.length > 0) console.error();

      throw new Error(`Gemini API failed: ${msg}`, { cause: error });
    }
  }
}

function toUsage(usage: Record<string, unknown>) {
  const count = (value: unknown) => (typeof value === "number" ? value : 0);
  const prompt = count(usage.promptTokenCount);
  // Thinking tokens are billed as output, and use up the reply limit, so they count as completion tokens.
  const completion = count(usage.candidatesTokenCount) + count(usage.thoughtsTokenCount);
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: typeof usage.totalTokenCount === "number" ? usage.totalTokenCount : prompt + completion,
  };
}
