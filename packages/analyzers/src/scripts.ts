import fs from "fs";
import path from "path";
import { detectPackageManager, getRunScriptCommand } from "./package-manager";
import { runCommand, type CommandResult, type RunCommandOptions } from "./run-command";

/** Whether `cwd` has a package.json: whether it is a Node.js project, as far as running scripts goes. */
export function hasPackageJson(cwd: string = process.cwd()): boolean {
  return fs.existsSync(path.join(cwd, "package.json"));
}

/** Names of the scripts defined in the project's package.json (empty if it can't be read). */
export function readScripts(cwd: string = process.cwd()): string[] {
  try {
    const pkgPath = path.join(cwd, "package.json");
    if (!fs.existsSync(pkgPath)) return [];
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
    if (typeof pkg.scripts !== "object" || pkg.scripts === null) return [];
    return Object.keys(pkg.scripts);
  } catch {
    return [];
  }
}

/** The command a package.json script runs, or undefined when there is no such script (or it is not a string). */
export function readScriptText(cwd: string, name: string): string | undefined {
  try {
    const pkgPath = path.join(cwd, "package.json");
    if (!fs.existsSync(pkgPath)) return undefined;
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
    const text = pkg?.scripts?.[name];
    return typeof text === "string" ? text : undefined;
  } catch {
    return undefined;
  }
}

/** The three checks BugZero runs, in order. */
export type StepName = "build" | "lint" | "test";

/** A project's own commands from `.bugzerorc`: a command to run for a step, or false to skip the step. */
export type StepCommands = Partial<Record<StepName, string | false>>;

export interface StepOptions extends RunCommandOptions {
  /** Steps not listed here run the package.json script of the same name */
  commands?: StepCommands;
}

/** Runs one step: the project's own command for it when there is one, else its package.json script. */
export async function runStep(step: StepName, cwd?: string, options?: StepOptions): Promise<CommandResult> {
  const command = options?.commands?.[step];
  if (command === false) return { success: true, output: "", skipped: true, disabled: true };
  if (command !== undefined) return runCommand(command, cwd, { ...options, localBins: true });
  if (!hasPackageJson(cwd)) return { success: true, output: "", skipped: true, noCommand: true };
  return runScript(step, cwd, options);
}

/**
 * Runs a package.json script with the project's package manager. If the
 * project doesn't define the script, the step is reported as skipped
 * rather than failed — a missing "lint" script isn't a lint failure.
 */
export async function runScript(
  script: string,
  cwd?: string,
  options?: RunCommandOptions
): Promise<CommandResult> {
  if (!readScripts(cwd).includes(script)) {
    return { success: true, output: "", skipped: true };
  }
  return runCommand(getRunScriptCommand(detectPackageManager(cwd), script), cwd, options);
}
