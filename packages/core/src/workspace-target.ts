import { discoverWorkspaces, findWorkspaceRoot } from "@opspilot/analyzers";
import fs from "fs";
import path from "path";

/** The package a `--workspace` run works on, and where its settings come from. */
export interface WorkspaceTarget {
  /** The monorepo root */
  root: string;
  /** The package's folder: where the project's files are read and changed, and its commands run */
  cwd: string;
  /** The folder whose `.bugzerorc` applies: the package's if it has one, else the root's */
  settingsDir: string;
  /** Where the settings come from: the package's file, the root's file, or neither exists */
  settingsFrom: "package" | "root" | "none";
  name: string;
  /** The package's folder relative to the root, with "/" */
  relativeDir: string;
}

const SETTINGS_FILE = ".bugzerorc";

/** "./packages\\web/" and "packages/web" are the same folder. */
function normalizedFolder(text: string): string {
  return text.trim().replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
}

/**
 * Picks the package a `--workspace` flag names, by its package name or its folder relative to the monorepo root.
 * Every failure says what is wrong and what to do: a root with no workspaces, a name that matches nothing (with the
 * packages there are), or a name that matches two.
 */
export function resolveWorkspaceTarget(root: string, selector: string): WorkspaceTarget {
  const wanted = selector.trim();
  if (wanted === "") throw new Error("--workspace needs the name or folder of a package, such as --workspace @acme/web or --workspace packages/web.");

  const packages = discoverWorkspaces(root);
  if (packages === undefined) {
    const parent = findWorkspaceRoot(root);
    throw new Error(
      parent === undefined
        ? `--workspace needs a monorepo, and ${root} declares no workspaces (no pnpm-workspace.yaml, and no "workspaces" in package.json). Leave out --workspace, or point --path at the monorepo's root.`
        : `${root} is itself a package of the monorepo at ${parent}. Run BugZero from there with --path ${parent} --workspace <package>, or leave out --workspace.`
    );
  }

  const folder = normalizedFolder(wanted);
  const matches = packages.filter((candidate) => candidate.name === wanted || candidate.relativeDir === folder);
  const found = [...new Set(matches)];
  if (found.length > 1) {
    throw new Error(`--workspace ${wanted} matches more than one package (${found.map((m) => `${m.name} in ${m.relativeDir}`).join(", ")}). Use the folder to pick one.`);
  }
  if (found.length === 0) {
    const available = packages.length === 0 ? "its workspaces match no package" : `the packages are ${packages.map((p) => `${p.name} (${p.relativeDir})`).join(", ")}`;
    throw new Error(`No package named or in the folder "${wanted}" in the monorepo at ${root}; ${available}.`);
  }

  const [target] = found;
  const own = fs.existsSync(path.join(target.dir, SETTINGS_FILE));
  const shared = !own && fs.existsSync(path.join(root, SETTINGS_FILE));
  return {
    root,
    cwd: target.dir,
    settingsDir: shared ? root : target.dir,
    settingsFrom: own ? "package" : shared ? "root" : "none",
    name: target.name,
    relativeDir: target.relativeDir,
  };
}
