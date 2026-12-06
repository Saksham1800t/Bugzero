import { defaultGoCommands, type GoOptions } from "./go";
import { defaultJavaCommands, type JavaOptions } from "./java";
import { defaultPythonCommands, type FindPythonOptions } from "./python";
import { defaultRustCommands, type RustOptions } from "./rust";
import type { StepCommands, StepName } from "./scripts";

/** The commands BugZero knows for a kind of project, and which kind that is. */
export interface DefaultCommands {
  kind: "Go" | "Java" | "Python" | "Rust";
  commands: StepCommands;
}

export interface DefaultProjectOptions {
  go?: GoOptions;
  rust?: RustOptions;
  java?: JavaOptions;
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
 * The commands to run in a project of a kind BugZero knows, when `.bugzerorc` does not say. Go, Rust and Java come
 * before Python: go.mod, Cargo.toml and pom.xml or a Gradle script are stronger signs than the files a Python
 * script folder inside such a project might have.
 */
export function defaultProjectCommands(cwd: string, options: DefaultProjectOptions = {}): DefaultCommands | undefined {
  const steps = options.steps ?? ["build", "lint", "test"];

  if (steps.includes("build") || steps.includes("test")) {
    const go = only(defaultGoCommands(cwd, options.go), steps);
    if (go) return { kind: "Go", commands: go };
    const rust = only(defaultRustCommands(cwd, options.rust), steps);
    if (rust) return { kind: "Rust", commands: rust };
    const java = only(defaultJavaCommands(cwd, options.java), steps);
    if (java) return { kind: "Java", commands: java };
  }
  if (steps.includes("test")) {
    const python = only(defaultPythonCommands(cwd, options.python), steps);
    if (python) return { kind: "Python", commands: python };
  }
  return undefined;
}
