import { defaultGoCommands, type GoOptions } from "./go";
import { defaultPythonCommands, type FindPythonOptions } from "./python";
import { defaultRustCommands, type RustOptions } from "./rust";
import type { StepCommands, StepName } from "./scripts";

/** The commands BugZero knows for a kind of project, and which kind that is. */
export interface DefaultCommands {
  kind: "Go" | "Python" | "Rust";
  commands: StepCommands;
}

export interface DefaultProjectOptions {
  go?: GoOptions;
  rust?: RustOptions;
  python?: FindPythonOptions;
  /** Only look for defaults for these steps (all three when not given). Steps left out are never looked up. */
  steps?: StepName[];
}

/** What is left of `commands` once only `steps` are kept, or undefined when none is. */
function only(commands: StepCommands | undefined, steps: StepName[]): StepCommands | undefined {
  if (commands === undefined) return undefined;
  const kept = Object.fromEntries(Object.entries(commands).filter(([step]) => steps.includes(step as StepName)));
  return Object.keys(kept).length === 0 ? undefined : (kept as StepCommands);
}

/**
 * The commands to run in a project of a kind BugZero knows, when `.bugzerorc` does not say. Go and Rust come
 * before Python: go.mod and Cargo.toml are stronger signs than the files a Python script folder inside a Go or
 * Rust project might have.
 */
export function defaultProjectCommands(cwd: string, options: DefaultProjectOptions = {}): DefaultCommands | undefined {
  const steps = options.steps ?? ["build", "lint", "test"];

  if (steps.includes("build") || steps.includes("test")) {
    const go = only(defaultGoCommands(cwd, options.go), steps);
    if (go) return { kind: "Go", commands: go };
    const rust = only(defaultRustCommands(cwd, options.rust), steps);
    if (rust) return { kind: "Rust", commands: rust };
  }
  if (steps.includes("test")) {
    const python = only(defaultPythonCommands(cwd, options.python), steps);
    if (python) return { kind: "Python", commands: python };
  }
  return undefined;
}
