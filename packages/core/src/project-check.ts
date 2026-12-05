import { detectPackageManager, type PackageManager, type StepCommands } from "@opspilot/analyzers";
import fs from "fs";
import path from "path";

const hasPackageJson = (cwd: string) => fs.existsSync(path.join(cwd, "package.json"));

/**
 * Fails fast with a clear message when `cwd` is not a project BugZero can check, instead of reporting a confusing
 * build failure. A Node.js project has a package.json; a project of another kind is accepted once `.bugzerorc`
 * gives at least one step a command to run.
 */
export function assertProject(cwd: string, commands: StepCommands = {}): void {
  if (hasPackageJson(cwd)) return;
  if (Object.values(commands).some((command) => typeof command === "string")) return;
  throw new Error(
    `No package.json found in ${cwd}. Point --path at a Node.js project, or, to check a project of another kind, set "commands" in .bugzerorc (see the README).`
  );
}

/** The package manager a Node.js project uses, or "none" for a folder without a package.json. */
export function projectPackageManager(cwd: string): PackageManager | "none" {
  return hasPackageJson(cwd) ? detectPackageManager(cwd) : "none";
}
