import fs from "fs";
import path from "path";
import { MAX_SEARCH_MATCHES, MAX_SEARCH_MATCHES_PER_FILE } from "@opspilot/prompts";
import type { ProtectedPathRules } from "@opspilot/shared";
import { fenced, locate, oneLine, type ToolAnswer } from "./access";

/** The most files one search looks through. */
const MAX_SEARCHED_FILES = 5_000;
/** Bigger files are almost always data or generated, so they are not searched. */
const MAX_SEARCHED_BYTES = 1024 * 1024;
const MAX_LINE_CHARS = 200;
/** Generated folders that would crowd out real results. They are searched only when asked for by path. */
const GENERATED_FOLDERS = new Set([".next", ".turbo", "coverage"]);

export interface SearchRequest {
  text: string;
  /** A folder or file to search; the whole project when not given */
  path?: string;
}

/** A file to look in: where it is, and the project-relative paths it can be reached by. */
interface Candidate {
  absolutePath: string;
  /** Where the file really is, and where the request makes it appear to be. Both must be allowed. */
  relPaths: [real: string, apparent: string];
}

const joinRel = (folder: string, name: string) => (folder === "" ? name : `${folder}/${name}`);

function allowed(rules: ProtectedPathRules, relPaths: string[]): boolean {
  return relPaths.every((rel) => rules.readBlockedBy(rel) === undefined);
}

/**
 * Every file below a folder that the model may see, a folder's own files before its subfolders. Links are
 * not followed, so the walk cannot leave the project or go round in circles.
 */
function* filesBelow(folder: Candidate, rules: ProtectedPathRules): Generator<Candidate> {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(folder.absolutePath, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const child = (name: string): Candidate => ({
    absolutePath: path.join(folder.absolutePath, name),
    relPaths: [joinRel(folder.relPaths[0], name), joinRel(folder.relPaths[1], name)],
  });

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = child(entry.name);
    if (allowed(rules, file.relPaths)) yield file;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || GENERATED_FOLDERS.has(entry.name)) continue;
    const subfolder = child(entry.name);
    if (allowed(rules, subfolder.relPaths)) yield* filesBelow(subfolder, rules);
  }
}

type Target = { ok: true; files: Iterable<Candidate>; where: string } | { ok: false; reason: string };

/** What a search should look through, given the path the model asked for. */
function target(cwd: string, requested: string | undefined, rules: ProtectedPathRules): Target {
  const root = path.resolve(cwd);
  if (requested === undefined || path.resolve(root, requested) === root) {
    return { ok: true, files: filesBelow({ absolutePath: root, relPaths: ["", ""] }, rules), where: "" };
  }

  const found = locate(cwd, requested, rules);
  if (!found.ok) return found;
  try {
    const stats = fs.statSync(found.absolutePath);
    // Through a link, the files below are somewhere else in the project: the rules apply there too.
    const realPath = fs.realpathSync.native(found.absolutePath);
    const real = path.relative(fs.realpathSync.native(root), realPath).split(path.sep).join("/");
    const start: Candidate = { absolutePath: realPath, relPaths: [real, found.relPath] };
    const where = found.relPath;
    if (stats.isDirectory()) return { ok: true, files: filesBelow(start, rules), where };
    if (stats.isFile()) return { ok: true, files: [start], where };
    return { ok: false, reason: "that is not a file or a folder." };
  } catch {
    return { ok: false, reason: "there is no such file or folder." };
  }
}

/** A matching line, shortened to the part around the match when it is long. */
function excerpt(line: string, matchAt: number): string {
  if (line.length <= MAX_LINE_CHARS) return line;
  const from = Math.max(0, matchAt - MAX_LINE_CHARS / 2);
  const to = from + MAX_LINE_CHARS;
  return `${from > 0 ? "..." : ""}${line.slice(from, to)}${to < line.length ? "..." : ""}`;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * The answer to a model's search: the lines that contain the text, ignoring case, in files inside the project
 * that `rules` let the model read. The text is matched as written, never as a pattern.
 */
export function searchProject(cwd: string, request: SearchRequest, rules: ProtectedPathRules): ToolAnswer {
  const quoted = oneLine(JSON.stringify(request.text));
  const found = target(cwd, request.path, rules);
  if (!found.ok) {
    return {
      text: `### Search results for ${quoted}\nNot searched: ${oneLine(found.reason)}`,
      summary: `searched for ${quoted}: not searched (${oneLine(request.path ?? "")} cannot be searched)`,
    };
  }

  const needle = request.text.toLowerCase();
  const matches: string[] = [];
  const notes = new Set<string>();
  let searched = 0;
  let matchedFiles = 0;
  let large = 0;

  search: for (const file of found.files) {
    if (searched >= MAX_SEARCHED_FILES) {
      notes.add(`The search stopped after ${MAX_SEARCHED_FILES} files. Give a "path" to search the rest.`);
      break;
    }
    searched++;

    let content: string;
    try {
      if (fs.statSync(file.absolutePath).size > MAX_SEARCHED_BYTES) {
        large++;
        continue;
      }
      const bytes = fs.readFileSync(file.absolutePath);
      if (bytes.includes(0)) continue;
      content = bytes.toString("utf-8");
    } catch {
      continue;
    }

    let inThisFile = 0;
    for (const [index, line] of content.split(/\r?\n/).entries()) {
      const at = line.toLowerCase().indexOf(needle);
      if (at === -1) continue;
      if (inThisFile === MAX_SEARCH_MATCHES_PER_FILE) {
        notes.add(`Only the first ${MAX_SEARCH_MATCHES_PER_FILE} matching lines of a file are shown. Read the file to see the rest.`);
        break;
      }
      if (matches.length === MAX_SEARCH_MATCHES) {
        notes.add(`Only the first ${MAX_SEARCH_MATCHES} matching lines are shown. Search a narrower "path" or a longer text.`);
        break search;
      }
      if (inThisFile === 0) matchedFiles++;
      inThisFile++;
      matches.push(`${oneLine(file.relPaths[1])}:${index + 1}: ${excerpt(line, at)}`);
    }
  }

  if (large > 0) notes.add(`${plural(large, "large file")} ${large === 1 ? "was" : "were"} not searched.`);

  const heading = `### Search results for ${quoted}${found.where ? ` in ${oneLine(found.where)}` : ""}`;
  const body = matches.length ? fenced(matches.join("\n")) : "No lines containing that text were found in the files you may see.";
  const footer = [...notes].map((note) => `\n[${note}]`).join("");
  const sending = matches.length
    ? `sending ${plural(matches.length, "matching line")} from ${plural(matchedFiles, "file")}`
    : "0 matching lines";
  return { text: `${heading}\n${body}${footer}`, summary: `searched for ${quoted}: ${sending}` };
}
