import fs from "fs";
import path from "path";

/** One package inside a monorepo. */
export interface WorkspacePackage {
  /** The `name` in its package.json, or its folder when it has none */
  name: string;
  /** Absolute path of its folder */
  dir: string;
  /** Its folder relative to the monorepo root, with "/" */
  relativeDir: string;
}

/** How deep a `**` is followed, so a huge tree cannot make discovery slow. */
const MAX_DEPTH = 6;

function readJson(file: string): any {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return undefined;
  }
}

/** The entries under `packages:` in a pnpm-workspace.yaml. Only the plain list form pnpm documents is read. */
export function pnpmWorkspacePatterns(yaml: string): string[] {
  const patterns: string[] = [];
  let inPackages = false;
  for (const raw of yaml.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "").trimEnd();
    if (line.trim() === "") continue;
    if (/^\S/.test(line)) {
      inPackages = /^packages\s*:/.test(line);
      // `packages: ["a/*", "b"]` on one line
      const inline = line.match(/^packages\s*:\s*\[(.*)\]\s*$/);
      if (inline) patterns.push(...inline[1].split(",").map(unquote).filter(Boolean));
      continue;
    }
    const item = inPackages ? line.match(/^\s*-\s*(.+)$/) : null;
    if (item) patterns.push(unquote(item[1]));
  }
  return patterns;
}

function unquote(text: string): string {
  return text.trim().replace(/^(['"])(.*)\1$/, "$2").trim();
}

/** The workspace patterns a folder declares (pnpm's file wins over package.json, as it does for pnpm), or undefined. */
function declaredPatterns(root: string): string[] | undefined {
  try {
    const yaml = fs.readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf-8");
    return pnpmWorkspacePatterns(yaml);
  } catch {
    // no pnpm-workspace.yaml
  }
  const workspaces = readJson(path.join(root, "package.json"))?.workspaces;
  const list = Array.isArray(workspaces) ? workspaces : Array.isArray(workspaces?.packages) ? workspaces.packages : undefined;
  return list?.filter((entry: unknown): entry is string => typeof entry === "string");
}

/** A folder name pattern with `*` as the only wildcard, such as `pkg-*`. */
function segmentMatcher(segment: string): (name: string) => boolean {
  const source = segment.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  const regex = new RegExp(`^${source}$`);
  return (name) => regex.test(name);
}

function subdirectories(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== "node_modules" && !entry.name.startsWith("."))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** The folders under `root` that a pattern such as `packages/*` or `apps/**` names, as paths relative to it. */
function expand(root: string, pattern: string): string[] {
  const segments = pattern.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "").split("/").filter(Boolean);
  const found: string[] = [];

  const walk = (relative: string[], rest: string[], depth: number): void => {
    if (rest.length === 0) {
      found.push(relative.join("/"));
      return;
    }
    if (depth > MAX_DEPTH) return;
    const [head, ...tail] = rest;
    const here = path.join(root, ...relative);
    if (head === "**") {
      walk(relative, tail, depth);
      for (const name of subdirectories(here)) walk([...relative, name], rest, depth + 1);
    } else if (/[*?]/.test(head)) {
      const matches = segmentMatcher(head);
      for (const name of subdirectories(here)) if (matches(name)) walk([...relative, name], tail, depth + 1);
    } else if (!head.startsWith(".") && head !== "node_modules" && fs.existsSync(path.join(here, head))) {
      walk([...relative, head], tail, depth + 1);
    }
  };
  walk([], segments, 0);
  return found;
}

/**
 * The packages of the monorepo whose root is `root`, found from its pnpm-workspace.yaml or the `workspaces` of its
 * package.json (npm, Yarn and Bun). A pattern is a folder such as `apps/web`, or one with `*` or `**` in it, and
 * one that starts with `!` leaves folders out. Only a folder with its own package.json is a package, and the root
 * itself never is. Gives undefined when the folder declares no workspaces, and none when it declares ones that match
 * nothing. Reads files only.
 */
export function discoverWorkspaces(root: string): WorkspacePackage[] | undefined {
  const patterns = declaredPatterns(root);
  if (patterns === undefined) return undefined;

  const included = new Set<string>();
  const excluded = new Set<string>();
  for (const pattern of patterns) {
    const negated = pattern.startsWith("!");
    for (const relative of expand(root, negated ? pattern.slice(1) : pattern)) (negated ? excluded : included).add(relative);
  }

  const packages: WorkspacePackage[] = [];
  for (const relativeDir of [...included].sort()) {
    if (relativeDir === "" || excluded.has(relativeDir)) continue;
    const dir = path.join(root, ...relativeDir.split("/"));
    const manifest = readJson(path.join(dir, "package.json"));
    if (manifest === undefined) continue;
    packages.push({ name: typeof manifest.name === "string" && manifest.name !== "" ? manifest.name : relativeDir, dir, relativeDir });
  }
  return packages;
}

/**
 * The monorepo `dir` is a package of: the nearest folder above it that declares workspaces and counts `dir` among
 * them. Undefined for a folder that is not part of one, such as a lone project, or one the workspaces leave out.
 */
export function findWorkspaceRoot(dir: string): string | undefined {
  const start = path.resolve(dir);
  for (let parent = path.dirname(start); ; parent = path.dirname(parent)) {
    const packages = discoverWorkspaces(parent);
    if (packages?.some((candidate) => path.resolve(candidate.dir) === start)) return parent;
    if (parent === path.dirname(parent)) return undefined;
  }
}
