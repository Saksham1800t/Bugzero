import { FILE_REQUEST_EXAMPLE, SEARCH_REQUEST_EXAMPLE } from "@opspilot/prompts";
import { createProtectedPathRules, type ProtectedPathRules } from "@opspilot/shared";
import { oneLine, type ToolAnswer } from "./access";
import { readRequestedFiles } from "./read-file";
import { parseToolRequest } from "./request";
import { searchProject } from "./search";

export type { ToolAnswer } from "./access";

/**
 * What to send back to a model that replied with a tool request: what it asked for, or what was wrong with the
 * request. Returns null for any other reply, which is then handled as a fix.
 */
export function answerToolRequest(
  reply: string,
  cwd: string,
  rules: ProtectedPathRules = createProtectedPathRules()
): ToolAnswer | null {
  const request = parseToolRequest(reply);
  switch (request.kind) {
    case "none":
      return null;
    case "invalid":
      return {
        text: `### Your request could not be used\n${request.error}\n\nReply with the fix, or with a request like one of these:\n${FILE_REQUEST_EXAMPLE}\n${SEARCH_REQUEST_EXAMPLE}`,
        summary: `a request that could not be used: ${oneLine(request.error)}`,
      };
    case "read_file":
      return readRequestedFiles(cwd, request.files, rules);
    case "search":
      return searchProject(cwd, request, rules);
  }
}
