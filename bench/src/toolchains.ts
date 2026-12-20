import { spawnSync } from "child_process";
import os from "os";
import { analyzers } from "./native";
import type { Toolchain } from "./fixtures";

/** Whether a toolchain can be run on this machine. */
export type Probe = (toolchain: Toolchain) => boolean;

const COMMANDS: Record<Exclude<Toolchain, "node" | "python">, [string, string[]]> = {
  go: ["go", ["version"]],
  cargo: ["cargo", ["--version"]],
  javac: ["javac", ["-version"]],
};

/** Tries the tool: one that is not installed, or does not start, is not there. */
export const defaultProbe: Probe = (toolchain) => {
  // Node.js is running this, and BugZero is run with it.
  if (toolchain === "node") return true;
  // The same Python BugZero itself would use, found from a folder with no virtual environment.
  if (toolchain === "python") return analyzers.findPython(os.tmpdir()) !== undefined;
  const [command, args] = COMMANDS[toolchain];
  return spawnSync(command, args, { stdio: "ignore", timeout: 30_000 }).status === 0;
};

/** The ones of `needs` that cannot be run here, in the order given. */
export function missingToolchains(needs: readonly Toolchain[], probe: Probe = defaultProbe): Toolchain[] {
  return needs.filter((toolchain) => !probe(toolchain));
}

/** The Python to use in a fixture's commands, or undefined when there is none. */
export function pythonCommand(): string | undefined {
  return analyzers.findPython(os.tmpdir());
}
