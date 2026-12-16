import {
  defaultProjectCommands,
  detectPackageManager,
  getRunScriptCommand,
  hasPackageJson,
  readScripts,
  type StepName,
} from "@opspilot/analyzers";
import { detectFramework } from "./framework-detector";
import { resolveCommands } from "./options";
import { projectPackageManager } from "./project-check";

/** What one of the three checks will do in a project, and where that comes from. */
export interface StepPlan {
  step: StepName;
  /** The command that runs, or undefined when the step has nothing to run or is switched off */
  command?: string;
  /** Why the step has no command, when it has none */
  skipped?: "off" | "none";
  source: "bugzerorc" | "default" | "script" | "none";
}

export interface ProjectSummary {
  framework: string;
  packageManager: string;
  /** The kind of project BugZero's own default commands are for, such as "Go", when it is not a Node.js project */
  kind?: string;
  steps: StepPlan[];
}

/**
 * What BugZero would run in this project, worked out the way a run works it out and without running anything:
 * the commands in `.bugzerorc` first, then BugZero's own for a Go, Rust, Java or Python project, then the
 * package.json scripts. `configured` is the `commands` setting from `.bugzerorc`.
 */
export function describeProject(cwd: string, configured?: unknown): ProjectSummary {
  const own = resolveCommands(configured);
  const wanted = (["build", "test"] as const).filter((step) => own[step] === undefined);
  const found = wanted.length === 0 ? undefined : defaultProjectCommands(cwd, { steps: [...wanted] });
  const scripts = readScripts(cwd);
  const manager = hasPackageJson(cwd) ? detectPackageManager(cwd) : undefined;

  const steps = (["build", "lint", "test"] as const).map((step): StepPlan => {
    const mine = own[step];
    if (mine === false) return { step, skipped: "off", source: "bugzerorc" };
    if (typeof mine === "string") return { step, command: mine, source: "bugzerorc" };
    const standard = found?.commands[step];
    if (typeof standard === "string") return { step, command: standard, source: "default" };
    if (manager && scripts.includes(step)) return { step, command: getRunScriptCommand(manager, step), source: "script" };
    return { step, skipped: "none", source: "none" };
  });

  return { framework: detectFramework(cwd), packageManager: projectPackageManager(cwd), kind: found?.kind, steps };
}
