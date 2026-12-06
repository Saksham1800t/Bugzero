import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { hasPackageJson, type StepCommands } from "./scripts";

const MAVEN_FILES = ["pom.xml"];
const GRADLE_FILES = ["build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts"];

const exists = (cwd: string, files: string[]) => files.some((file) => fs.existsSync(path.join(cwd, file)));

/** Whether `cwd` is a Maven project (it has a pom.xml) or a Gradle one (a build or settings script). */
export function isJavaProject(cwd: string = process.cwd()): boolean {
  return exists(cwd, MAVEN_FILES) || exists(cwd, GRADLE_FILES);
}

export interface JavaOptions {
  platform?: NodeJS.Platform;
  /** Whether running this command, from the project folder, starts a working build tool. Defaults to trying `<command> --version`. */
  works?: (command: string, cwd: string) => boolean;
}

function runsTool(command: string, cwd: string): boolean {
  // A shell finds mvn.cmd, gradlew.bat and the like on Windows. The command is one of a few fixed names.
  return spawnSync(command, ["--version"], { cwd, shell: true, stdio: "ignore", timeout: 120_000 }).status === 0;
}

interface Tool {
  /** The name of the tool, and so of its wrapper script without the extension */
  name: "mvn" | "gradle";
  wrapper: "mvnw" | "gradlew";
  build: string;
  test: string;
}

// Maven prints compile and test failures at error level, which -q keeps. Gradle's test failures are lifecycle
// messages that -q would hide, so the test run is not quiet.
const MAVEN: Tool = { name: "mvn", wrapper: "mvnw", build: "-B -q test-compile", test: "-B -q test" };
const GRADLE: Tool = {
  name: "gradle",
  wrapper: "gradlew",
  build: "--console=plain -q compileJava compileTestJava",
  test: "--console=plain test",
};

/** How to start the tool: the project's own wrapper if there is one and it runs, else the installed tool. */
function launcher(tool: Tool, cwd: string, platform: NodeJS.Platform, works: (command: string, cwd: string) => boolean): string | undefined {
  const windows = platform === "win32";
  const script = windows ? `${tool.wrapper}.${tool.name === "mvn" ? "cmd" : "bat"}` : tool.wrapper;
  if (fs.existsSync(path.join(cwd, script))) {
    const command = windows ? script : `./${script}`;
    if (works(command, cwd)) return command;
  }
  return works(tool.name, cwd) ? tool.name : undefined;
}

/**
 * The commands BugZero runs in a Maven or Gradle project that sets none: compile the main and test code, and run
 * the tests, with the project's wrapper (mvnw, gradlew) when it has one that runs. Maven is tried before Gradle
 * for a folder with both. No lint step. Undefined when the folder is not a Java project, when no build tool can be
 * run, and when the folder is also a Node.js project, which keeps its scripts.
 */
export function defaultJavaCommands(cwd: string, options: JavaOptions = {}): StepCommands | undefined {
  if (hasPackageJson(cwd) || !isJavaProject(cwd)) return undefined;

  const platform = options.platform ?? process.platform;
  const works = options.works ?? runsTool;
  const tools = [...(exists(cwd, MAVEN_FILES) ? [MAVEN] : []), ...(exists(cwd, GRADLE_FILES) ? [GRADLE] : [])];

  for (const tool of tools) {
    const start = launcher(tool, cwd, platform, works);
    if (start) return { build: `${start} ${tool.build}`, test: `${start} ${tool.test}` };
  }
  return undefined;
}
