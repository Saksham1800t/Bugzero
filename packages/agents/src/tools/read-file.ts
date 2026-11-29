import fs from "fs";
import { MAX_FILES_PER_REQUEST, MAX_REQUEST_CHARS, MAX_REQUESTED_FILE_CHARS } from "@opspilot/prompts";
import { projectRelativePaths, resolveInsideProject, type ProtectedPathRules } from "@opspilot/shared";
import type { FileRequest } from "./request";

/** A file bigger than this is not loaded at all, even to show a few lines of it. */
const MAX_LOADABLE_BYTES = 5 * 1024 * 1024;

/** What one file adds to the answer, and how many characters of its content that used. */
interface Section {
  text: string;
  used: number;
}

/** Keeps text that holds a path the model wrote on one short line, so it cannot imitate the headings around it. */
function oneLine(text: string): string {
  return text.replace(/[\r\n\u2028\u2029]+/g, " ").slice(0, 500);
}

function notShown(name: string, reason: string): Section {
  return { text: `--- File: ${oneLine(name)} ---\nNot shown: ${oneLine(reason)}`, used: 0 };
}

/** A code fence longer than any run of backticks in the content, so the content cannot close it. */
function fenced(content: string): string {
  const longest = Math.max(0, ...(content.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}\n${content}${content.endsWith("\n") ? "" : "\n"}${fence}`;
}

type Loaded = { ok: true; relPath: string; content: string } | { ok: false; reason: string };

/** Loads a requested file, if it is inside the project and is one the model may see. */
function load(cwd: string, requested: string, rules: ProtectedPathRules): Loaded {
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
    if (pattern !== undefined) {
      return {
        ok: false,
        reason: `files matching "${pattern}" are never shown (secrets, .git, node_modules and BugZero's backups).`,
      };
    }
  }

  try {
    const stats = fs.statSync(resolved.absolutePath);
    if (stats.isDirectory()) return { ok: false, reason: "that is a folder, not a file." };
    // Anything else (a pipe or a device) could hang the run when read.
    if (!stats.isFile()) return { ok: false, reason: "that is not a regular file." };
    if (stats.size > MAX_LOADABLE_BYTES) return { ok: false, reason: "the file is too large to read." };

    const bytes = fs.readFileSync(resolved.absolutePath);
    if (bytes.includes(0)) return { ok: false, reason: "it looks like a binary file." };
    return { ok: true, relPath: relPaths[0], content: bytes.toString("utf-8") };
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    return { ok: false, reason: missing ? "there is no such file." : "the file could not be read." };
  }
}

/** The asked-for part of one file, in whole lines, using at most `remaining` characters of content. */
function readOne(cwd: string, request: FileRequest, rules: ProtectedPathRules, remaining: number): Section {
  const file = load(cwd, request.path, rules);
  if (!file.ok) return notShown(request.path, file.reason);
  const name = oneLine(file.relPath);
  if (file.content === "") return { text: `--- File: ${name} ---\n(the file is empty)`, used: 0 };

  const lines = file.content.split(/(?<=\n)/);
  const total = lines.length;
  const start = request.startLine ?? 1;
  if (start > total) {
    return notShown(file.relPath, `the file has only ${total} line${total === 1 ? "" : "s"}.`);
  }
  const end = Math.min(request.endLine ?? total, total);

  const limit = Math.min(MAX_REQUESTED_FILE_CHARS, remaining);
  let content = "";
  let last = start - 1;
  while (last < end && content.length + lines[last].length <= limit) {
    content += lines[last];
    last++;
  }

  let note = "";
  if (last < start) {
    // Not even the first line fits. With the whole allowance of a file left, it never will, so cut it.
    if (limit < MAX_REQUESTED_FILE_CHARS) {
      return notShown(file.relPath, "this request has reached its size limit. Ask for this file again.");
    }
    content = lines[start - 1].slice(0, limit);
    last = start;
    note = `\n[Cut here: line ${start} is longer than the limit.${
      start < total ? ` To see what follows it, ask for "startLine": ${start + 1}.` : ""
    }]`;
  } else if (last < end) {
    const left = total - last;
    note = `\n[Cut here by the size limit: ${left} more line${left === 1 ? "" : "s"} in this file. To see them, ask for "startLine": ${last + 1}.]`;
  }

  return {
    text: `--- File: ${name} (lines ${start}-${last} of ${total}) ---\n${fenced(content)}${note}`,
    used: content.length,
  };
}

/**
 * The answer to a model's request for files: each file's content, or the reason it is not shown. Only files
 * inside the project that `rules` let the model read are ever loaded, within the size limits.
 */
export function readRequestedFiles(cwd: string, files: FileRequest[], rules: ProtectedPathRules): string {
  let remaining = MAX_REQUEST_CHARS;
  const sections = files.slice(0, MAX_FILES_PER_REQUEST).map((request) => {
    const section = readOne(cwd, request, rules, remaining);
    remaining -= section.used;
    return section.text;
  });

  const extra = files.length - MAX_FILES_PER_REQUEST;
  if (extra > 0) {
    sections.push(
      `${extra} more file${extra === 1 ? " was" : "s were"} not read: one request may ask for at most ${MAX_FILES_PER_REQUEST} files.`
    );
  }
  return `### Files you asked for\n\n${sections.join("\n\n")}`;
}
