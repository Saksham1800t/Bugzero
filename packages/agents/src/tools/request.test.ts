import { FILE_REQUEST_EXAMPLE, SEARCH_REQUEST_EXAMPLE } from "@opspilot/prompts";
import { describe, expect, it } from "vitest";
import { parseToolRequest } from "./request";

const request = (files: unknown) => JSON.stringify({ tool: "read_file", files });

/** The error of a reply that must be reported back as an unusable request. */
function errorFor(reply: string): string {
  const parsed = parseToolRequest(reply);
  expect(parsed.kind).toBe("invalid");
  return parsed.kind === "invalid" ? parsed.error : "";
}

describe("parseToolRequest", () => {
  it("reads a request for several files, with and without line ranges", () => {
    const parsed = parseToolRequest(request([{ path: "src/a.ts" }, { path: "src/b.ts", startLine: 10, endLine: 20 }]));

    expect(parsed).toEqual({
      kind: "read_file",
      files: [{ path: "src/a.ts" }, { path: "src/b.ts", startLine: 10, endLine: 20 }],
    });
  });

  it("understands the examples that the prompt shows the model", () => {
    expect(parseToolRequest(FILE_REQUEST_EXAMPLE).kind).toBe("read_file");
    expect(parseToolRequest(SEARCH_REQUEST_EXAMPLE).kind).toBe("search");
  });

  it("reads a search, with or without a path", () => {
    expect(parseToolRequest('{"tool": "search", "text": "interface User"}')).toEqual({
      kind: "search",
      text: "interface User",
    });
    expect(parseToolRequest('{"tool": "search", "text": "x(", "path": "src"}')).toEqual({
      kind: "search",
      text: "x(",
      path: "src",
    });
  });

  it.each(["null", '""', '"  "'])("treats a search path of %s as the whole project", (value) => {
    expect(parseToolRequest(`{"tool": "search", "text": "x", "path": ${value}}`)).toEqual({ kind: "search", text: "x" });
  });

  it.each([
    ["no text", '{"tool": "search"}'],
    ["empty text", '{"tool": "search", "text": ""}'],
    ["blank text", '{"tool": "search", "text": "   "}'],
    ["text that is not a string", '{"tool": "search", "text": 5}'],
    ["text over several lines", '{"tool": "search", "text": "a\\nb"}'],
    ["very long text", JSON.stringify({ tool: "search", text: "x".repeat(201) })],
    ["a path that is not a string", '{"tool": "search", "text": "x", "path": ["src"]}'],
  ])("reports a search with %s", (_name, reply) => {
    expect(errorFor(reply)).toMatch(/"text"|"path"/);
  });

  it("accepts a plain list of paths", () => {
    expect(parseToolRequest(request(["a.ts", "b.ts"]))).toEqual({
      kind: "read_file",
      files: [{ path: "a.ts" }, { path: "b.ts" }],
    });
  });

  it("treats a null line number as not given", () => {
    expect(parseToolRequest(request([{ path: "a.ts", startLine: null, endLine: null }]))).toEqual({
      kind: "read_file",
      files: [{ path: "a.ts" }],
    });
  });

  it("finds the request inside code fences and surrounding words", () => {
    const reply = `I need one more file.\n\`\`\`json\n${request([{ path: "a.ts" }])}\n\`\`\`\n`;

    expect(parseToolRequest(reply).kind).toBe("read_file");
  });

  it.each([
    ["a fix", JSON.stringify({ rootCause: "x", explanation: "y", patches: [{ filePath: "a", search: "b", replace: "c" }] })],
    ["a fix that also names a tool", JSON.stringify({ tool: "read_file", patches: [{ filePath: "a", search: "b", replace: "c" }] })],
    ["a broken fix", '{"rootCause": "x", "patches": ['],
    ["a fix whose code mentions a tool", '{"rootCause": "x", "patches": [{"search": "{"tool": 1}'],
    ["plain words", "I could not work out what is wrong."],
    ["an empty reply", ""],
    ["unrelated JSON", '{"answer": 42}'],
    ["a JSON list", "[1, 2]"],
  ])("leaves %s alone", (_name, reply) => {
    expect(parseToolRequest(reply)).toEqual({ kind: "none" });
  });

  it("reports an unknown tool by name", () => {
    const error = errorFor('{"tool": "run_command", "command": "rm -rf ."}');

    expect(error).toContain("run_command");
    expect(error).toContain("read_file");
    expect(error).toContain("search");
  });

  it.each([
    ["is cut off", '{"tool": "read_file", "files": [{"path": "a.ts"'],
    ["is not valid JSON", '{"tool": "read_file", files: [a.ts]}'],
    ["has two objects", `${request(["a.ts"])}\n${request(["b.ts"])}`],
  ])("reports a request that %s", (_name, reply) => {
    expect(errorFor(reply)).toContain("valid JSON");
  });

  it.each([
    ["no files", '{"tool": "read_file"}'],
    ["an empty list", request([])],
    ["files that are not a list", request("a.ts")],
    ["an entry that is not a file", request([42])],
    ["an entry without a path", request([{ startLine: 1 }])],
    ["an empty path", request([{ path: "  " }])],
    ["one good and one bad entry", request([{ path: "a.ts" }, {}])],
  ])("reports a request with %s", (_name, reply) => {
    expect(errorFor(reply)).toContain('"path"');
  });

  it.each([
    ["zero", { startLine: 0 }],
    ["negative", { endLine: -3 }],
    ["fractional", { startLine: 1.5 }],
    ["text", { startLine: "10" }],
    ["backwards", { startLine: 20, endLine: 10 }],
  ])("reports a %s line range", (_name, range) => {
    expect(errorFor(request([{ path: "a.ts", ...range }]))).toContain("line");
  });
});
