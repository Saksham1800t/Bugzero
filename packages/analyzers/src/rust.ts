import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { hasPackageJson, type StepCommands } from "./scripts";

/** Whether `cwd` is a Rust package or workspace: it has a Cargo.toml. */
export function isRustProject(cwd: string = process.cwd()): boolean {
  return fs.existsSync(path.join(cwd, "Cargo.toml"));
}

export interface RustOptions {
  /** Whether running this command starts a working cargo. Defaults to trying `<command> --version`. */
  works?: (command: string) => boolean;
}

function runsCargo(command: string): boolean {
  return spawnSync(command, ["--version"], { stdio: "ignore", timeout: 10_000 }).status === 0;
}

/**
 * The commands BugZero runs in a Rust project that sets none: check the code (it finds the same compiler errors as
 * a build, much faster) and run the tests. No lint step, since clippy is an extra many installs lack. Undefined
 * when the folder is not a Rust project, when cargo cannot be run, and when the folder is also a Node.js project,
 * which keeps its scripts.
 */
export function defaultRustCommands(cwd: string, options: RustOptions = {}): StepCommands | undefined {
  if (hasPackageJson(cwd) || !isRustProject(cwd)) return undefined;
  if (!(options.works ?? runsCargo)("cargo")) return undefined;
  return { build: "cargo check", test: "cargo test" };
}
