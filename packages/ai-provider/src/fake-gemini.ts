// A stand-in for Gemini's generateContent for tests: a local HTTP server, so nothing leaves the machine.
// Not part of the package's exports.
import http from "http";
import type { AddressInfo } from "net";

export interface FakeGeminiRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, any>;
}

export interface FakeGeminiReply {
  /** An error status, answered with `json` */
  status?: number;
  json?: unknown;
  /** The answer, as one part. Left out for a reply with no text. */
  text?: string;
  /** Parts marked as thinking summaries, put before the answer */
  thoughts?: string[];
  finishReason?: string;
  /** Sent instead of candidates, for a prompt that was blocked */
  blockReason?: string;
  promptTokens?: number;
  candidateTokens?: number;
  thoughtTokens?: number;
}

export interface FakeGemini {
  /** The address of the server, with no path */
  url: string;
  requests: FakeGeminiRequest[];
  close(): Promise<void>;
}

/** The body of a normal answer. */
export function generateContentResponse(reply: FakeGeminiReply): unknown {
  const prompt = reply.promptTokens ?? 10;
  const candidates = reply.candidateTokens ?? 5;
  const thoughts = reply.thoughtTokens;
  const usageMetadata = {
    promptTokenCount: prompt,
    ...(candidates > 0 ? { candidatesTokenCount: candidates } : {}),
    ...(thoughts !== undefined ? { thoughtsTokenCount: thoughts } : {}),
    totalTokenCount: prompt + candidates + (thoughts ?? 0),
  };
  if (reply.blockReason) return { promptFeedback: { blockReason: reply.blockReason }, usageMetadata };
  const parts = [
    ...(reply.thoughts ?? []).map((text) => ({ text, thought: true })),
    ...(reply.text === undefined ? [] : [{ text: reply.text }]),
  ];
  return {
    candidates: [{ content: { role: "model", ...(parts.length > 0 ? { parts } : {}) }, finishReason: reply.finishReason ?? "STOP", index: 0 }],
    usageMetadata,
    modelVersion: "fake-1",
  };
}

/** Starts the server. `respond` is called for each request, with its position in the order received. */
export async function startFakeGemini(respond: (request: FakeGeminiRequest, index: number) => FakeGeminiReply): Promise<FakeGemini> {
  const requests: FakeGeminiRequest[] = [];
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
      const request: FakeGeminiRequest = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body };
      const reply = respond(request, requests.length);
      requests.push(request);

      res.setHeader("Content-Type", "application/json");
      if (reply.status !== undefined && reply.status >= 400) {
        res.writeHead(reply.status);
        res.end(JSON.stringify(reply.json ?? { error: { code: reply.status, message: "fake error", status: "INTERNAL" } }));
        return;
      }
      res.writeHead(200);
      res.end(JSON.stringify(generateContentResponse(reply)));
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
