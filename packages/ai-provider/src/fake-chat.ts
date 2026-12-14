// A stand-in for a Chat Completions service (OpenAI, OpenRouter) for tests: a local HTTP server, so nothing
// leaves the machine. Not part of the package's exports.
import http from "http";
import type { AddressInfo } from "net";

export interface FakeChatRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, any>;
}

export interface FakeChatReply {
  /** An error status, answered with `json` */
  status?: number;
  json?: unknown;
  text?: string | null;
  finishReason?: string;
  refusal?: string;
  promptTokens?: number;
  completionTokens?: number;
}

export interface FakeChat {
  /** The address of the server, with no path */
  url: string;
  requests: FakeChatRequest[];
  close(): Promise<void>;
}

/** The body of a normal answer. */
export function chatCompletion(reply: FakeChatReply, model: string): unknown {
  const promptTokens = reply.promptTokens ?? 10;
  const completionTokens = reply.completionTokens ?? 5;
  return {
    id: "chatcmpl-fake",
    object: "chat.completion",
    model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: reply.text === undefined ? "fixed!" : reply.text, ...(reply.refusal ? { refusal: reply.refusal } : {}) },
        finish_reason: reply.finishReason ?? "stop",
      },
    ],
    usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens },
  };
}

/** Starts the server. `respond` is called for each request, with its position in the order received. */
export async function startFakeChat(respond: (request: FakeChatRequest, index: number) => FakeChatReply): Promise<FakeChat> {
  const requests: FakeChatRequest[] = [];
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
      const request: FakeChatRequest = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body };
      const reply = respond(request, requests.length);
      requests.push(request);

      res.setHeader("Content-Type", "application/json");
      if (reply.status !== undefined && reply.status >= 400) {
        res.writeHead(reply.status);
        res.end(JSON.stringify(reply.json ?? { error: { message: "fake error", type: "api_error", code: null } }));
        return;
      }
      res.writeHead(200);
      res.end(JSON.stringify(chatCompletion(reply, body.model)));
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
