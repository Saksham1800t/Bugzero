import { runStep, type StepOptions } from "./scripts";

export const runBuild = (cwd?: string, options?: StepOptions) => runStep("build", cwd, options);
