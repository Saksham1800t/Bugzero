import axios from "axios";
import { getErrorHints } from "./error-hints";
import { resolveModel } from "./model";
import { AIProvider, InvokeOptions, InvokeResult } from "./provider";

export class OpenRouterProvider implements AIProvider {
  async invoke(prompt: string, options?: InvokeOptions): Promise<InvokeResult> {
    const model = resolveModel(options?.cwd);

    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      console.error(`\n❌ [BugZero] Error: OPENROUTER_API_KEY environment variable is not set.`);
      console.error(`👉 Please configure it using one of the following methods:`);
      console.error(`   - On macOS/Linux: export OPENROUTER_API_KEY="your_openrouter_api_key_here"`);
      console.error(`   - On Windows (PowerShell): $env:OPENROUTER_API_KEY="your_openrouter_api_key_here"`);
      console.error(`   - Or add it to a .env file at the root of the project you are fixing:`);
      console.error(`     OPENROUTER_API_KEY=your_openrouter_api_key_here`);
      if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) {
        console.error(`   You have an Anthropic key set. To use Anthropic directly, set "model": "claude-opus-5-5" (or another`);
        console.error(`   Claude model, written without a slash) in .bugzerorc.`);
      }
      console.error();
      throw new Error("Missing OPENROUTER_API_KEY environment variable.");
    }

    try {
      const response = await axios.post(
        "https://openrouter.ai/api/v1/chat/completions",
        {
          model: model,
          messages: [
            {
              role: "user",
              content: prompt,
            },
          ],
          ...(options?.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
        },
        {
          headers: {
            Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
            "Content-Type": "application/json",
          },
        }
      );

      if (response.data?.error) {
        throw new Error(response.data.error.message || JSON.stringify(response.data.error));
      }

      const choice = response.data.choices[0];
      return {
        content: choice.message.content ?? "",
        model: model,
        usage: response.data.usage,
        ...(choice.finish_reason === "length" ? { truncated: true } : {}),
      };
    } catch (error: any) {
      let msg = error.message;
      if (error.response?.data?.error?.message) {
        msg = error.response.data.error.message;
      } else if (error.response?.data?.message) {
        msg = error.response.data.message;
      }

      console.error(`\n❌ [BugZero] OpenRouter API Error: ${msg}`);
      const hints = getErrorHints({ status: error.response?.status, message: msg, model });
      for (const line of hints) console.error(line);
      if (hints.length > 0) console.error();

      throw new Error(`OpenRouter API failed: ${msg}`);
    }
  }
}