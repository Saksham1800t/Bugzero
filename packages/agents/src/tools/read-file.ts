import fs from "fs";
import { MAX_FILES_PER_REQUEST, MAX_REQUEST_CHARS, MAX_REQUESTED_FILE_CHARS } from "@opspilot/prompts";
import type { ProtectedPathRules } from "@opspilot/shared";
import { fenced, locate, oneLine, type ToolAnswer } from "./access";
import type { FileRequest } from "./request";

/** A file bigger than this is not loaded at all, even to show a few lines of it. */
const MAX_LOADABLE_BYTES = 5 * 1024 * 1024;

/** What one file adds to the answer, and how many characters of its content that used. */
interface Section {
  text: string;
  used: number;
  /** Set when something of the file is sent: its path and the lines */
  sent?: string;
  /** Set when nothing of it is sent: its path */
  refused?: string;
}

function notShown(name: string, reason: string): Section {
  return { text: `--- File: ${oneLine(name)} ---\nNot shown: ${oneLine(reason)}`, used: 0, refused: oneLine(name) };
}

type Loaded = { ok: true; relPath: string; content: string } | { ok: false; reason: string };

/** Loads a requested file, if it is inside the project and is one the model may see. */
function load(cwd: string, requested: string, rules: ProtectedPathRules): Loaded {
  const found = locate(cwd, requested, rules);
  if (!found.ok) return found;

  try {
    const stats = fs.statSync(found.absolutePath);
    if (stats.isDirectory()) return { ok: false, reason: "that is a folder, not a file." };
    // Anything else (a pipe or a device) could hang the run when read.
    if (!stats.isFile()) return { ok: false, reason: "that is not a regular file." };
    if (stats.size > MAX_LOADABLE_BYTES) return { ok: false, reason: "the file is too large to read." };

    const bytes = fs.readFileSync(found.absolutePath);
    if (bytes.includes(0)) return { ok: false, reason: "it looks like a binary file." };
    return { ok: true, relPath: found.relPath, content: bytes.toString("utf-8") };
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
  if (file.content === "") {
    return { text: `--- File: ${name} ---\n(the file is empty)`, used: 0, sent: `${name} (empty)` };
  }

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

  const range = `lines ${start}-${last} of ${total}`;
  return {
    text: `--- File: ${name} (${range}) ---\n${fenced(content)}${note}`,
    used: content.length,
    sent: `${name} (${range})`,
  };
}

/**
 * The answer to a model's request for files: each file's content, or the reason it is not shown. Only files
 * inside the project that `rules` let the model read are ever loaded, within the size limits.
 */
export function readRequestedFiles(cwd: string, files: FileRequest[], rules: ProtectedPathRules): ToolAnswer {
  let remaining = MAX_REQUEST_CHARS;
  const sections = files.slice(0, MAX_FILES_PER_REQUEST).map((request) => {
    const section = readOne(cwd, request, rules, remaining);
    remaining -= section.used;
    return section;
  });

  const texts = sections.map((section) => section.text);
  const extra = files.length - MAX_FILES_PER_REQUEST;
  if (extra > 0) {
    texts.push(
      `${extra} more file${extra === 1 ? " was" : "s were"} not read: one request may ask for at most ${MAX_FILES_PER_REQUEST} files.`
    );
  }

  const sent = sections.flatMap((section) => section.sent ?? []);
  const refused = sections.flatMap((section) => section.refused ?? []);
  const withheld = refused.length ? `; not sending ${refused.join(", ")}` : "";
  return {
    text: `### Files you asked for\n\n${texts.join("\n\n")}`,
    summary: `sending ${sent.join(", ") || "no files"}${withheld}`,
  };
}
