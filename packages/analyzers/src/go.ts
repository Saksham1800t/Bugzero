import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { hasPackageJson, type StepCommands } from "./scripts";

/** Whether `cwd` is a Go module: it has a go.mod, or a go.work that ties several modules together. */
export function isGoProject(cwd: string = process.cwd()): boolean {
  return ["go.mod", "go.work"].some((file) => fs.existsSync(path.join(cwd, file)));
}

export interface GoOptions {
  /** Whether running this command starts a working Go. Defaults to trying `<command> version`. */
  works?: (command: string) => boolean;
}

function runsGo(command: string): boolean {
  return spawnSync(command, ["version"], { stdio: "ignore", timeout: 10_000 }).status === 0;
}

/**
 * The commands BugZero runs in a Go project that sets none: build and test the whole module. No lint step, since
 * `go vet` can fail a project that builds and passes its tests. Undefined when the folder is not a Go project, when
 * Go cannot be run, and when the folder is also a Node.js project, which keeps its scripts.
 */
export function defaultGoCommands(cwd: string, options: GoOptions = {}): StepCommands | undefined {
  if (hasPackageJson(cwd) || !isGoProject(cwd)) return undefined;
  if (!(options.works ?? runsGo)("go")) return undefined;
  return { build: "go build ./...", test: "go test ./..." };
}
