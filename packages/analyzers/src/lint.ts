import { runStep, type StepOptions } from "./scripts";

export const runLint = (cwd?: string, options?: StepOptions) => runStep("lint", cwd, options);
