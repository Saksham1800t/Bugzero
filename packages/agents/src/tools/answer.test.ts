import fs from "fs";
import os from "os";
import path from "path";
import { createProtectedPathRules } from "@opspilot/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { answerToolRequest } from "./index";

let project: string;

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-answer-test-"));
  fs.writeFileSync(path.join(project, "types.ts"), "export type Id = number;\n");
  fs.writeFileSync(path.join(project, ".env"), "TOKEN=TOP-SECRET-VALUE\n");
});

afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true });
});

const rules = createProtectedPathRules();
const fix = JSON.stringify({ rootCause: "x", explanation: "y", patches: [{ filePath: "a", search: "b", replace: "c" }] });

describe("answerToolRequest", () => {
  it("returns nothing for a reply that is a fix", () => {
    expect(answerToolRequest(fix, project, rules)).toBeNull();
  });

  it("returns the requested files", () => {
    const answer = answerToolRequest('{"tool":"read_file","files":["types.ts"]}', project, rules);

    expect(answer?.text).toContain("Files you asked for");
    expect(answer?.text).toContain("export type Id = number;");
  });

  it("returns search results", () => {
    const answer = answerToolRequest('{"tool":"search","text":"type Id"}', project, rules);

    expect(answer?.text).toContain("Search results");
    expect(answer?.text).toContain("types.ts:1:");
  });

  it("tells the model what was wrong with its request and shows the right shapes", () => {
    const answer = answerToolRequest('{"tool":"grep","pattern":"x"}', project, rules);

    expect(answer?.text).toContain("could not be used");
    expect(answer?.text).toContain("grep");
    expect(answer?.text).toContain('"tool": "read_file"');
    expect(answer?.text).toContain('"tool": "search"');
    expect(answer?.summary).toContain("could not be used");
  });

  it.each(['{"tool":"read_file","files":[".env"]}', '{"tool":"search","text":"TOKEN"}'])(
    "protects secrets even when no rules are passed: %s",
    (reply) => {
      expect(answerToolRequest(reply, project)?.text).not.toContain("TOP-SECRET-VALUE");
    }
  );
});
