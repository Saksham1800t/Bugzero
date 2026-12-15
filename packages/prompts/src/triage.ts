import { truncateLogs } from "./analyze-build";

/** The most files the triage model is shown; a project that names more is triaged on the first of them. */
export const MAX_TRIAGE_FILES = 60;
/** Fewer files than this are all shown: choosing among so few saves too little to be worth a request. */
export const MIN_FILES_TO_TRIAGE = 3;
/** The errors shown to the triage model. Shorter than for the main model, which also gets the files. */
const MAX_TRIAGE_LOG_CHARS = 8_000;

/**
 * The request to the cheaper model: which of these files must the main model read to fix these errors?
 * It sees the errors and the file names only, never what is in the files. The errors are program output and may
 * contain text that tries to steer it; the worst that does is a different choice among the listed files.
 */
export function buildTriagePrompt(errorOutput: string, files: readonly string[]): string {
  const listed = files.slice(0, MAX_TRIAGE_FILES);
  return `You help a coding assistant decide which source files to read before it fixes a failing build, lint or test run.

Here is the error output (very long output is shortened in the middle):

\`\`\`
${truncateLogs(errorOutput, MAX_TRIAGE_LOG_CHARS)}
\`\`\`

These files are mentioned by the errors or sit next to files that are:
${listed.map((file) => `- ${file}`).join("\n")}

Choose the files the assistant must read to understand and fix these errors: every file the errors point at, and any other listed file the fix is likely to need. Leave out files that have nothing to do with the errors.

Reply with ONLY a JSON object in this shape, with paths written exactly as listed above and no other text:
{"files": ["path/one.ts", "path/two.ts"]}`;
}

/** The form a path takes in a list: "/" between folders, no "./" in front. */
function normalized(file: string): string {
  return file.trim().replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
}

/**
 * The files the triage model chose, kept to those that were offered to it and in the order they were offered. Null
 * when the reply does not name at least one offered file, so that the caller shows every file instead of none.
 */
export function parseTriageReply(reply: string, offered: readonly string[]): string[] | null {
  const json = reply.match(/\{[\s\S]*\}/) ?? reply.match(/\[[\s\S]*\]/);
  if (!json) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(json[0]);
  } catch {
    return null;
  }

  const named = Array.isArray(parsed) ? parsed : (parsed as { files?: unknown } | null)?.files;
  if (!Array.isArray(named)) return null;

  const chosen = new Set(named.filter((file): file is string => typeof file === "string").map(normalized));
  const kept = offered.slice(0, MAX_TRIAGE_FILES).filter((file) => chosen.has(file));
  return kept.length > 0 ? kept : null;
}
