import { runStep, type StepOptions } from "./scripts";

export const runTests = (cwd?: string, options?: StepOptions) => runStep("test", cwd, options);
