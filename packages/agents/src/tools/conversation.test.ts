import fs from "fs";
import os from "os";
import path from "path";
import { createProtectedPathRules } from "@opspilot/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runToolConversation } from "./conversation";

let project: string;

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-conversation-test-"));
  fs.writeFileSync(path.join(project, "types.ts"), "export type Id = number;\n");
});

afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true });
});

const rules = createProtectedPathRules();
const fix = JSON.stringify({ rootCause: "x", explanation: "y", patches: [{ filePath: "a", search: "b", replace: "c" }] });
const readTypes = '{"tool":"read_file","files":["types.ts"]}';
const searchId = '{"tool":"search","text":"type Id"}';

/** A model that gives these replies in turn. */
function scripted(...replies: (string | null)[]) {
  return vi.fn(async (_prompt: string) => {
    if (replies.length === 0) throw new Error("The fake model was asked for more replies than were scripted.");
    return replies.shift() as string | null;
  });
}

const converse = (ask: ReturnType<typeof scripted>, maxRequests: number, onRequest?: (summary: string, used: number) => void) =>
  runToolConversation({ prompt: "BASE PROMPT", cwd: project, rules, maxRequests, ask, onRequest });

describe("runToolConversation", () => {
  it("answers each request, adding to the prompt, until the model replies with a fix", async () => {
    const ask = scripted(searchId, readTypes, fix);

    const result = await converse(ask, 3);

    expect(result).toEqual({ reply: fix, limitReached: false });
    const prompts = ask.mock.calls.map(([prompt]) => prompt);
    expect(prompts[0]).toBe("BASE PROMPT");
    expect(prompts[1].startsWith("BASE PROMPT")).toBe(true);
    expect(prompts[1]).toContain("types.ts:1: export type Id = number;");
    expect(prompts[1]).toContain("2 more requests");
    expect(prompts[2].startsWith(prompts[1])).toBe(true);
    expect(prompts[2]).toContain("(lines 1-1 of 1)");
    expect(prompts[2]).toContain("1 more request ");
  });

  it("sends nothing extra when the first reply is a fix", async () => {
    const ask = scripted(fix);

    expect(await converse(ask, 3)).toEqual({ reply: fix, limitReached: false });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("stops answering after the last allowed request", async () => {
    const ask = scripted(readTypes, readTypes, readTypes);

    const result = await converse(ask, 2);

    expect(ask).toHaveBeenCalledTimes(3);
    expect(ask.mock.calls[2][0]).toContain("That was your last request");
    expect(result).toEqual({ reply: readTypes, limitReached: true });
  });

  it("counts a request it could not use, so a confused model cannot go on for ever", async () => {
    const wrong = '{"tool":"write_file"}';
    const ask = scripted(wrong, wrong);

    const result = await converse(ask, 1);

    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1][0]).toContain("could not be used");
    expect(result.limitReached).toBe(true);
  });

  it("serves nothing when no requests are allowed", async () => {
    const ask = scripted(readTypes);

    expect(await converse(ask, 0)).toEqual({ reply: readTypes, limitReached: false });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("stops when a request cannot be made", async () => {
    const ask = scripted(readTypes, null);

    expect(await converse(ask, 3)).toEqual({ reply: null, limitReached: false });
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("reports each request as it is answered", async () => {
    const onRequest = vi.fn();

    await converse(scripted(readTypes, searchId, fix), 3, onRequest);

    expect(onRequest.mock.calls).toEqual([
      ["sending types.ts (lines 1-1 of 1)", 1],
      ['searched for "type Id": sending 1 matching line from 1 file', 2],
    ]);
  });
});
