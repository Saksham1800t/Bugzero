import fs from "fs";
import os from "os";
import path from "path";
import { buildAnalysisPrompt } from "@opspilot/prompts";
import { createProtectedPathRules } from "@opspilot/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

    expect(answer).toContain("Files you asked for");
    expect(answer).toContain("export type Id = number;");
  });

  it("tells the model what was wrong with its request and shows the right shape", () => {
    const answer = answerToolRequest('{"tool":"grep","pattern":"x"}', project, rules);

    expect(answer).toContain("could not be used");
    expect(answer).toContain("grep");
    expect(answer).toContain('"tool": "read_file"');
  });

  it("protects secrets even when no rules are passed", () => {
    const answer = answerToolRequest('{"tool":"read_file","files":[".env"]}', project);

    expect(answer).not.toContain("TOP-SECRET-VALUE");
  });

  it("serves a scripted model until it replies with a fix, without ever sending a secret", async () => {
    const model = vi
      .fn<(prompt: string) => Promise<string>>()
      .mockResolvedValueOnce('{"tool":"write_file","files":["types.ts"]}')
      .mockResolvedValueOnce('{"tool":"read_file","files":[".env","../x","types.ts"]}')
      .mockResolvedValueOnce(fix);

    let prompt = buildAnalysisPrompt("error TS2322", project, { rules, fileRequests: true });
    let reply = await model(prompt);
    for (let answer = answerToolRequest(reply, project, rules); answer !== null; answer = answerToolRequest(reply, project, rules)) {
      prompt += `\n\n${answer}`;
      reply = await model(prompt);
    }

    expect(reply).toBe(fix);
    expect(model).toHaveBeenCalledTimes(3);
    const lastPrompt = model.mock.calls[2][0];
    expect(lastPrompt).toContain("export type Id = number;");
    expect(lastPrompt).not.toContain("TOP-SECRET-VALUE");
  });
});
