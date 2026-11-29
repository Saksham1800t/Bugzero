import { FILE_REQUEST_EXAMPLE } from "@opspilot/prompts";
import { createProtectedPathRules, type ProtectedPathRules } from "@opspilot/shared";
import { readRequestedFiles } from "./read-file";
import { parseToolRequest } from "./request";

/**
 * What to send back to a model that replied with a tool request: the files it asked for, or what was wrong
 * with the request. Returns null for any other reply, which is then handled as a fix.
 */
export function answerToolRequest(
  reply: string,
  cwd: string,
  rules: ProtectedPathRules = createProtectedPathRules()
): string | null {
  const request = parseToolRequest(reply);
  switch (request.kind) {
    case "none":
      return null;
    case "invalid":
      return `### Your file request could not be used\n${request.error}\n\nReply with the fix, or with a request like this:\n${FILE_REQUEST_EXAMPLE}`;
    case "read_file":
      return readRequestedFiles(cwd, request.files, rules);
  }
}
