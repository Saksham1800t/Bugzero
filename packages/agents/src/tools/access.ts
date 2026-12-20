import { projectRelativePaths, resolveInsideProject, type ProtectedPathRules } from "@opspilot/shared";

/** What a tool sends back: `text` goes to the model, `summary` tells the person running BugZero what that was. */
export interface ToolAnswer {
  text: string;
  summary: string;
}

/**
 * Keeps text the model wrote (a path, a search) on one short line without control characters, so it cannot
 * imitate the headings around it or change what the terminal shows.
 */
export function oneLine(text: string): string {
  // The control characters are what this removes, so the regular expression has to name them.
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").slice(0, 500);
}

/** A code fence longer than any run of backticks in the content, so the content cannot close it. */
export function fenced(content: string): string {
  const longest = Math.max(0, ...(content.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}\n${content}${content.endsWith("\n") ? "" : "\n"}${fence}`;
}

/** Why a file that matches `pattern` is withheld. */
export function neverShown(pattern: string): string {
  return `files matching "${pattern}" are never shown (secrets, protected files, .git, node_modules, build output and BugZero's backups).`;
}

export type Located =
  | { ok: true; absolutePath: string; relPath: string }
  | { ok: false; reason: string };

/**
 * Finds a path the model asked about, if it is inside the project and is one the model may see. It does not
 * check that anything is there.
 */
export function locate(cwd: string, requested: string, rules: ProtectedPathRules): Located {
  const resolved = resolveInsideProject(cwd, requested);
  if (!resolved.ok) return { ok: false, reason: resolved.error };

  // Both where the path appears to be and where it really is, so a link or an alternative spelling of a
  // name cannot reach a protected file. This comes before looking for the file, so a refusal says
  // nothing about whether it exists.
  const relPaths = projectRelativePaths(cwd, resolved.absolutePath);
  // On Windows "name::$DATA" is another way to open "name".
  if (relPaths.some((rel) => rel.includes(":"))) return { ok: false, reason: 'the path contains ":".' };
  for (const rel of relPaths) {
    const pattern = rules.readBlockedBy(rel);
    if (pattern !== undefined) return { ok: false, reason: neverShown(pattern) };
  }
  return { ok: true, absolutePath: resolved.absolutePath, relPath: relPaths[0] };
}
