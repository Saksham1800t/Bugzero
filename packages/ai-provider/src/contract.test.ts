import path from "path";
import { afterEach } from "vitest";
import { AnthropicProvider } from "./anthropic";
import { startFakeAnthropic } from "./fake-anthropic";
import { startFakeChat, type FakeChatReply } from "./fake-chat";
import { startFakeGemini } from "./fake-gemini";
import { GeminiProvider } from "./gemini";
import { OllamaProvider } from "./ollama";
import { OpenAIProvider } from "./openai";
import { OpenRouterProvider } from "./openrouter";
import { describeProviderContract, type ContractReply, type ProviderUnderTest, type SeenRequest } from "./provider-contract";

// Variables set for a test are put back afterwards, so nothing leaks into another test or the machine.
const touched = new Map<string, string | undefined>();
function setEnv(values: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(values)) {
    if (!touched.has(name)) touched.set(name, process.env[name]);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}
afterEach(() => {
  for (const [name, value] of touched) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  touched.clear();
});

function chatReply(reply: ContractReply): FakeChatReply {
  if (reply.kind === "error") return { status: reply.status, json: { error: { message: reply.message, type: "invalid_request_error", code: null } } };
  return { text: reply.text, finishReason: reply.cutOff ? "length" : "stop", promptTokens: reply.promptTokens, completionTokens: reply.completionTokens };
}

/** A service that speaks the Chat Completions protocol, as OpenRouter and OpenAI do. */
function chatService(
  name: string,
  model: string,
  keyName: string,
  limitField: string,
  create: (baseUrl: string) => InstanceType<typeof OpenRouterProvider> | InstanceType<typeof OpenAIProvider>
): ProviderUnderTest {
  return {
    name,
    model,
    keyName,
    async start(respond, options) {
      const fake = await startFakeChat((_request, index) => chatReply(respond(index)));
      setEnv({ [keyName]: options?.credentials === false ? undefined : "test-key" });
      return {
        provider: create(fake.url),
        requests: () =>
          fake.requests.map(
            (request): SeenRequest => ({
              model: request.body.model,
              prompt: request.body.messages?.[0]?.content,
              limit: request.body[limitField],
              authorization: request.headers.authorization,
            })
          ),
        close: () => fake.close(),
      };
    },
  };
}

describeProviderContract(
  chatService("OpenRouter", "deepseek/deepseek-chat", "OPENROUTER_API_KEY", "max_tokens", (url) => new OpenRouterProvider({ url: `${url}/api/v1/chat/completions` }))
);

describeProviderContract(chatService("OpenAI", "gpt-4o", "OPENAI_API_KEY", "max_completion_tokens", (url) => new OpenAIProvider({ baseUrl: `${url}/v1` })));

describeProviderContract({
  name: "Ollama",
  model: "ollama/qwen2.5-coder:7b",
  async start(respond) {
    const fake = await startFakeChat((_request, index) => chatReply(respond(index)));
    setEnv({ OLLAMA_HOST: fake.url });
    return {
      provider: new OllamaProvider(),
      requests: () =>
        fake.requests.map(
          (request): SeenRequest => ({
            model: `ollama/${request.body.model}`,
            prompt: request.body.messages?.[0]?.content,
            limit: request.body.max_tokens,
            authorization: request.headers.authorization,
          })
        ),
      close: () => fake.close(),
    };
  },
});

describeProviderContract({
  name: "Gemini",
  model: "gemini-2.5-flash",
  keyName: "GEMINI_API_KEY",
  async start(respond, options) {
    const fake = await startFakeGemini((_request, index) => {
      const reply = respond(index);
      if (reply.kind === "error") return { status: reply.status, json: { error: { code: reply.status, message: reply.message, status: "UNAUTHENTICATED" } } };
      return { text: reply.text, finishReason: reply.cutOff ? "MAX_TOKENS" : "STOP", promptTokens: reply.promptTokens, candidateTokens: reply.completionTokens };
    });
    setEnv({ GEMINI_API_KEY: options?.credentials === false ? undefined : "test-key", GOOGLE_API_KEY: undefined });
    return {
      provider: new GeminiProvider({ baseUrl: fake.url }),
      requests: () =>
        fake.requests.map(
          (request): SeenRequest => ({
            model: decodeURIComponent(/\/models\/([^:]+):generateContent$/.exec(request.url)?.[1] ?? ""),
            prompt: request.body.contents?.[0]?.parts?.[0]?.text,
            limit: request.body.generationConfig?.maxOutputTokens,
            authorization: request.headers["x-goog-api-key"] === undefined ? undefined : `Bearer ${request.headers["x-goog-api-key"]}`,
          })
        ),
      close: () => fake.close(),
    };
  },
});

describeProviderContract({
  name: "Anthropic",
  model: "claude-haiku-4-5",
  keyName: "ANTHROPIC_API_KEY",
  async start(respond, options) {
    const fake = await startFakeAnthropic((_request, index) => {
      const reply = respond(index);
      if (reply.kind === "error") return { status: reply.status, json: { type: "error", error: { type: "authentication_error", message: reply.message } } };
      return {
        message: { text: reply.text, stopReason: reply.cutOff ? "max_tokens" : "end_turn", inputTokens: reply.promptTokens, outputTokens: reply.completionTokens },
      };
    });
    setEnv({
      ANTHROPIC_BASE_URL: fake.url,
      ANTHROPIC_API_KEY: options?.credentials === false ? undefined : "test-key",
      ANTHROPIC_AUTH_TOKEN: undefined,
      ANTHROPIC_PROFILE: undefined,
      ANTHROPIC_CONFIG_DIR: path.join(process.cwd(), "no-such-profile-folder"),
    });
    return {
      provider: new AnthropicProvider({ maxRetries: 0 }),
      requests: () =>
        fake.requests.map(
          (request): SeenRequest => ({
            model: request.body.model,
            prompt: request.body.messages?.[0]?.content,
            limit: request.body.max_tokens,
            authorization: request.headers.authorization,
          })
        ),
      close: () => fake.close(),
    };
  },
});
