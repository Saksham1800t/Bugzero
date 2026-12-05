import { runBuild } from "./build";
import { runLint } from "./lint";
import { hasPackageJson, readScripts, type StepOptions } from "./scripts";
import { runTests } from "./test";

export interface PipelineResult {
  success: boolean;
  step: "build" | "lint" | "test" | "none";
  output: string;
}

const STEPS = [
  { step: "build", label: "build", run: runBuild },
  { step: "lint", label: "lint", run: runLint },
  { step: "test", label: "tests", run: runTests },
] as const;

/**
 * Runs the project's build, lint, and test steps in order, stopping at the
 * first failure. A step runs the command given for it in `options.commands`,
 * else its package.json script. Steps with neither, and steps turned off, are
 * skipped, and a step that exceeds `options.timeoutMs` is stopped and counted
 * as failed.
 */
export async function runValidationPipeline(
  cwd?: string,
  options?: StepOptions
): Promise<PipelineResult> {
  const targetCwd = cwd ?? process.cwd();
  const scripts = readScripts(targetCwd);
  const nodeProject = hasPackageJson(targetCwd);

  let ranAnyStep = false;
  let turnedOff = false;

  for (const { step, label, run } of STEPS) {
    const command = options?.commands?.[step];
    if (command === false) {
      turnedOff = true;
      console.log(`[BugZero] Skipping ${label}: turned off in .bugzerorc.`);
      continue;
    }
    if (command === undefined && !scripts.includes(step)) {
      console.log(
        nodeProject
          ? `[BugZero] Skipping ${label}: no "${step}" script in package.json.`
          : `[BugZero] Skipping ${label}: no command for it in .bugzerorc.`
      );
      continue;
    }

    ranAnyStep = true;
    console.log(command === undefined ? `[BugZero] Running ${label}...` : `[BugZero] Running ${label}: ${command}`);
    const result = await run(targetCwd, options);
    if (!result.success) {
      return { success: false, step, output: result.output };
    }
  }

  if (!ranAnyStep) {
    console.warn(
      turnedOff
        ? "[BugZero] Every step is turned off or has no script — nothing to validate."
        : nodeProject
          ? "[BugZero] No build, lint, or test scripts found in package.json — nothing to validate."
          : "[BugZero] No build, lint, or test commands set in .bugzerorc — nothing to validate."
    );
  }

  return { success: true, step: "none", output: "" };
}
