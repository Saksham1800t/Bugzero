import {
  detectPackageManager,
  isGoProject,
  isJavaProject,
  isPythonProject,
  isRustProject,
  usesPytest,
  type PackageManager,
  type StepCommands,
} from "@opspilot/analyzers";
import fs from "fs";
import path from "path";

const hasPackageJson = (cwd: string) => fs.existsSync(path.join(cwd, "package.json"));

/**
 * Fails fast with a clear message when `cwd` is not a project BugZero can check, instead of reporting a confusing
 * build failure. A Node.js project has a package.json; a project of another kind is accepted once `.bugzerorc`
 * gives at least one step a command to run.
 */
export function assertProject(cwd: string, commands: StepCommands = {}): void {
  if (hasPackageJson(cwd)) return;
  if (Object.values(commands).some((command) => typeof command === "string")) return;

  if (isGoProject(cwd)) {
    throw new Error(
      `No package.json found in ${cwd}. This looks like a Go project, but BugZero could not run the go command (is Go installed and on your PATH?). Install it, or set "commands" in .bugzerorc (see the README).`
    );
  }
  if (isRustProject(cwd)) {
    throw new Error(
      `No package.json found in ${cwd}. This looks like a Rust project, but BugZero could not run cargo (is Rust installed and on your PATH?). Install it, or set "commands" in .bugzerorc (see the README).`
    );
  }
  if (isJavaProject(cwd)) {
    throw new Error(
      `No package.json found in ${cwd}. This looks like a Java project, but BugZero could not run Maven or Gradle (is it installed and on your PATH, with Java set up? A project's own mvnw or gradlew is used when it runs). Install it, or set "commands" in .bugzerorc (see the README).`
    );
  }
  if (isPythonProject(cwd)) {
    const why = usesPytest(cwd)
      ? "BugZero found pytest set up but could not run it (is it installed? A .venv or venv folder in the project is used when there is one). Install it, or"
      : "BugZero found no test setup it knows (pytest). To tell it how to check the project,";
    throw new Error(`No package.json found in ${cwd}. This looks like a Python project. ${why} set "commands" in .bugzerorc (see the README).`);
  }
  throw new Error(
    `No package.json found in ${cwd}. Point --path at a Node.js project, or, to check a project of another kind, set "commands" in .bugzerorc (see the README).`
  );
}

/** The package manager a Node.js project uses, or "none" for a folder without a package.json. */
export function projectPackageManager(cwd: string): PackageManager | "none" {
  return hasPackageJson(cwd) ? detectPackageManager(cwd) : "none";
}
