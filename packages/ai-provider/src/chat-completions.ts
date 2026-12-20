import axios from "axios";
import { modelFor } from "./model";
import { AIProvider, InvokeOptions, InvokeResult } from "./provider";

/** What a failed request tells us, for choosing the follow-up lines to print. */
export interface ChatErrorContext {
  /** HTTP status of the failed request, when there was a response */
  status?: number;
  /** The service's own error code, such as "insufficient_quota" */
  code?: string;
  /** The service's own error type, such as "invalid_request_error" */
  type?: string;
  /** The most specific error message available */
  message: string;
  /** The model the request was made with */
  model: string;
  /** True when no response came at all (the network, a proxy or DNS failed, or the request timed out) */
  connection: boolean;
}

/** How a service that speaks the Chat Completions protocol differs from the others. */
export interface ChatCompletionsConfig {
  /** The service's name, as shown in messages: "OpenRouter" */
  service: string;
  /** The environment variable holding its key: "OPENROUTER_API_KEY". Left out for a service that needs none. */
  keyName?: string;
  /** The address requests are posted to. A function is called for each request, so it can read the environment then. */
  url: string | (() => string);
  /** The model's name as the service knows it, when that differs from the name in .bugzerorc */
  requestModel?: (model: string) => string;
  /** The field that limits the reply. Newer OpenAI models reject max_tokens. */
  lengthField: "max_tokens" | "max_completion_tokens";
  /** Lines to add to the message about a missing key (such as how to use another service) */
  missingKeyNotes?: () => string[];
  /** Follow-up lines for a failed request */
  hints: (context: ChatErrorContext) => string[];
}

/**
 * A service that takes the OpenAI Chat Completions request and answers with `choices` and `usage`: OpenRouter
 * and OpenAI itself, and later any local server that copies the protocol. Each differs only in its
 * `ChatCompletionsConfig`.
 */
export class ChatCompletionsProvider implements AIProvider {
  constructor(protected readonly config: ChatCompletionsConfig) {}

  async invoke(prompt: string, options?: InvokeOptions): Promise<InvokeResult> {
    const { service, keyName, lengthField } = this.config;
    const model = modelFor(options);
    const url = typeof this.config.url === "function" ? this.config.url() : this.config.url;
    const sentModel = this.config.requestModel ? this.config.requestModel(model) : model;

    const apiKey = keyName ? process.env[keyName] : undefined;
    if (keyName && !apiKey) {
      const example = `your_${service.toLowerCase()}_api_key_here`;
      console.error(`\n❌ [BugZero] Error: ${keyName} environment variable is not set.`);
      console.error(`👉 Please configure it using one of the following methods:`);
      console.error(`   - On macOS/Linux: export ${keyName}="${example}"`);
      console.error(`   - On Windows (PowerShell): $env:${keyName}="${example}"`);
      console.error(`   - Or add it to a .env file at the root of the project you are fixing:`);
      console.error(`     ${keyName}=${example}`);
      for (const line of this.config.missingKeyNotes?.() ?? []) console.error(line);
      console.error();
      throw new Error(`Missing ${keyName} environment variable.`);
    }

    try {
      const response = await axios.post(
        url,
        {
          model: sentModel,
          messages: [
            {
              role: "user",
              content: prompt,
            },
          ],
          ...(options?.maxTokens !== undefined ? { [lengthField]: options.maxTokens } : {}),
        },
        {
          headers: {
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
            "Content-Type": "application/json",
          },
        }
      );

      if (response.data?.error) {
        throw new Error(response.data.error.message || JSON.stringify(response.data.error));
      }

      const choice = response.data.choices[0];
      if (!choice.message.content && choice.message.refusal) {
        throw new Error(`The model declined this request: ${choice.message.refusal}`);
      }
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

      console.error(`\n❌ [BugZero] ${service} API Error: ${msg}`);
      const hints = this.config.hints({
        status: error.response?.status,
        code: stringOrUndefined(error.response?.data?.error?.code),
        type: stringOrUndefined(error.response?.data?.error?.type),
        message: msg,
        model: sentModel,
        connection: Boolean(error.isAxiosError) && error.response === undefined,
      });
      for (const line of hints) console.error(line);
      if (hints.length > 0) console.error();

      throw new Error(`${service} API failed: ${msg}`, { cause: error });
    }
  }
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
