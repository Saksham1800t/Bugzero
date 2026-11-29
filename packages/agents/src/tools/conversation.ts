import type { ProtectedPathRules } from "@opspilot/shared";
import { answerToolRequest } from "./index";
import { parseToolRequest } from "./request";

export interface ToolConversation {
  /** The first prompt */
  prompt: string;
  cwd: string;
  rules: ProtectedPathRules;
  /** The most requests the model may make before it has to propose a fix. 0 means no tools. */
  maxRequests: number;
  /** Sends a prompt to the model. Null when the request cannot be made. */
  ask: (prompt: string) => Promise<string | null>;
  /** Told what is about to be sent in answer to each request, numbered from 1 */
  onRequest?: (summary: string, used: number) => void;
}

export interface ToolConversationResult {
  /** The model's last reply, or null when a request could not be made */
  reply: string | null;
  /** True when that reply is yet another tool request, made after the last one allowed */
  limitReached: boolean;
}

function remainingNote(left: number): string {
  if (left === 0) return "That was your last request in this attempt. Reply with the fix now.";
  return `You may make ${left} more request${left === 1 ? "" : "s"} in this attempt, or reply with the fix now.`;
}

/**
 * Asks the model for a fix, answering its requests to read and search the project along the way. The model
 * has no memory between calls, so each prompt is the one before with the answer added.
 */
export async function runToolConversation(options: ToolConversation): Promise<ToolConversationResult> {
  const { cwd, rules, maxRequests, ask, onRequest } = options;
  let prompt = options.prompt;
  let reply = await ask(prompt);

  for (let used = 1; reply !== null && used <= maxRequests; used++) {
    const answer = answerToolRequest(reply, cwd, rules);
    if (answer === null) break;
    onRequest?.(answer.summary, used);
    prompt += `\n\n${answer.text}\n\n${remainingNote(maxRequests - used)}`;
    reply = await ask(prompt);
  }

  const limitReached = maxRequests > 0 && reply !== null && parseToolRequest(reply).kind !== "none";
  return { reply, limitReached };
}
