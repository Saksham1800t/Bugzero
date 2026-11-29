import { MAX_SEARCH_TEXT_CHARS } from "@opspilot/prompts";
import type { SearchRequest } from "./search";

/** One file the model asked to see. Line numbers start at 1 and include both ends. */
export interface FileRequest {
  path: string;
  startLine?: number;
  endLine?: number;
}

export type ToolRequest =
  /** Not a tool request: handle the reply as a fix */
  | { kind: "none" }
  | { kind: "read_file"; files: FileRequest[] }
  | ({ kind: "search" } & SearchRequest)
  /** The model tried to use a tool but got it wrong. The error is written to be shown back to it. */
  | { kind: "invalid"; error: string };

const NONE: ToolRequest = { kind: "none" };

function invalid(error: string): ToolRequest {
  return { kind: "invalid", error };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLineNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/** One entry of `files`, or the reason it cannot be used. */
function parseFile(entry: unknown): FileRequest | string {
  const file = typeof entry === "string" ? { path: entry } : entry;
  if (!isObject(file) || typeof file.path !== "string" || file.path.trim() === "") {
    return 'Every entry in "files" needs a "path" that names a file.';
  }

  const request: FileRequest = { path: file.path };
  for (const key of ["startLine", "endLine"] as const) {
    const value = file[key];
    if (value === undefined || value === null) continue;
    if (!isLineNumber(value)) return `"${key}" must be a line number: a whole number, 1 or more.`;
    request[key] = value;
  }
  if (request.endLine !== undefined && request.endLine < (request.startLine ?? 1)) {
    return 'The line range is backwards: "endLine" is before "startLine".';
  }
  return request;
}

function parseReadFile(request: Record<string, unknown>): ToolRequest {
  if (!Array.isArray(request.files) || request.files.length === 0) {
    return invalid('"files" must be a list with at least one entry, each with a "path".');
  }

  const files: FileRequest[] = [];
  for (const entry of request.files) {
    const file = parseFile(entry);
    if (typeof file === "string") return invalid(file);
    files.push(file);
  }
  return { kind: "read_file", files };
}

function parseSearch({ text, path }: Record<string, unknown>): ToolRequest {
  if (typeof text !== "string" || text.trim() === "" || /[\r\n]/.test(text) || text.length > MAX_SEARCH_TEXT_CHARS) {
    return invalid(`"text" must be the text to find: one line of at most ${MAX_SEARCH_TEXT_CHARS} characters.`);
  }
  if (path === undefined || path === null || (typeof path === "string" && path.trim() === "")) {
    return { kind: "search", text };
  }
  if (typeof path !== "string") return invalid('"path" must name one folder or file, or be left out.');
  return { kind: "search", text, path };
}

/**
 * Reads a model's reply as a tool request, such as `{"tool": "search", "text": "interface User"}`. A reply
 * that proposes a fix is never treated as a request, even if it also names a tool.
 */
export function parseToolRequest(reply: string): ToolRequest {
  const cleaned = reply
    .replace(/```json\n?/g, "")
    .replace(/```\n?/g, "")
    .trim();
  const start = cleaned.indexOf("{");
  if (start === -1) return NONE;
  // Judged from how it begins, so that a request that is cut off or mistyped is still recognised as one.
  const looksLikeRequest = /^\{\s*"tool"\s*:/.test(cleaned.slice(start));

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, cleaned.lastIndexOf("}") + 1));
  } catch {
    return looksLikeRequest ? invalid("The request is not valid JSON. Reply with exactly one complete JSON object.") : NONE;
  }

  if (!isObject(parsed) || !("tool" in parsed)) return NONE;
  if (Array.isArray(parsed.patches) && parsed.patches.length > 0) return NONE;
  switch (parsed.tool) {
    case "read_file":
      return parseReadFile(parsed);
    case "search":
      return parseSearch(parsed);
    default:
      return invalid(`There is no tool called ${JSON.stringify(parsed.tool)}. The tools are "read_file" and "search".`);
  }
}
