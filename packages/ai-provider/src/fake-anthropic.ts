// A stand-in for api.anthropic.com for tests: a local HTTP server that answers like the Messages API, streaming
// included, so the real SDK runs against it and nothing leaves the machine. Not part of the package's exports.
import http from "http";
import type { AddressInfo } from "net";

export interface FakeRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, any>;
}

export interface FakeMessage {
  text?: string;
  model?: string;
  /** end_turn by default */
  stopReason?: string;
  stopDetails?: { type: "refusal"; category: string | null; explanation?: string | null };
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  /** Extra usage fields, such as `iterations` */
  usage?: Record<string, unknown>;
}

export interface FakeReply {
  /** An error status, answered with `json` (or a plain Anthropic-style error) */
  status?: number;
  json?: unknown;
  message?: FakeMessage;
}

export interface FakeAnthropic {
  /** The address to use as ANTHROPIC_BASE_URL */
  url: string;
  requests: FakeRequest[];
  close(): Promise<void>;
}

function event(name: string, data: unknown): string {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** The server-sent events of a streamed reply holding one text block. */
export function streamedMessage(message: FakeMessage): string {
  const model = message.model ?? "claude-opus-5-5";
  const usage = {
    input_tokens: message.inputTokens ?? 10,
    cache_creation_input_tokens: message.cacheCreationTokens ?? 0,
    cache_read_input_tokens: message.cacheReadTokens ?? 0,
    output_tokens: 1,
    ...message.usage,
  };
  const text = message.text ?? "";
  return [
    event("message_start", {
      type: "message_start",
      message: { id: "msg_fake", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage },
    }),
    event("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
    ...(text === "" ? [] : [event("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } })]),
    event("content_block_stop", { type: "content_block_stop", index: 0 }),
    event("message_delta", {
      type: "message_delta",
      delta: { stop_reason: message.stopReason ?? "end_turn", stop_sequence: null, ...(message.stopDetails ? { stop_details: message.stopDetails } : {}) },
      usage: { output_tokens: message.outputTokens ?? 5 },
    }),
    event("message_stop", { type: "message_stop" }),
  ].join("");
}

/** Starts the server. `respond` is called for each request, with its position in the order received. */
export async function startFakeAnthropic(respond: (request: FakeRequest, index: number) => FakeReply): Promise<FakeAnthropic> {
  const requests: FakeRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      let body: Record<string, any> = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf-8") || "{}");
      } catch {
        // leave the body empty
      }
      const request: FakeRequest = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body };
      const reply = respond(request, requests.length);
      requests.push(request);

      if (reply.status !== undefined && reply.status >= 400) {
        res.writeHead(reply.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(reply.json ?? { type: "error", error: { type: "api_error", message: "fake error" } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      // Like the real API, it answers with the model that was asked for unless the test says another one served it.
      res.end(streamedMessage({ ...reply.message, model: reply.message?.model ?? body.model }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
