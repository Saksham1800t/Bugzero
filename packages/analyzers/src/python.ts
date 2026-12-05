import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { hasPackageJson, type StepCommands } from "./scripts";

/** Files that say a folder is a Python project. A lone .py file does not: it could be a script in anything. */
const MARKER_FILES = ["pyproject.toml", "setup.py", "setup.cfg", "Pipfile", "pytest.ini", "tox.ini"];

/** requirements.txt, requirements-dev.txt and the like, in the project folder. */
function requirementsFiles(cwd: string): string[] {
  try {
    return fs.readdirSync(cwd).filter((name) => /^requirements([-_.].+)?\.txt$/i.test(name));
  } catch {
    return [];
  }
}

/** Whether `cwd` looks like a Python project, going by the files Python tooling uses to describe one. */
export function isPythonProject(cwd: string = process.cwd()): boolean {
  return MARKER_FILES.some((file) => fs.existsSync(path.join(cwd, file))) || requirementsFiles(cwd).length > 0;
}

function readText(file: string): string {
  try {
    return fs.readFileSync(file, "utf-8");
  } catch {
    return "";
  }
}

/** Whether the project clearly uses pytest: configures it, has a conftest.py, or lists it as a dependency. */
export function usesPytest(cwd: string = process.cwd()): boolean {
  const exists = (file: string) => fs.existsSync(path.join(cwd, file));
  if (exists("pytest.ini") || exists("conftest.py") || exists("tests/conftest.py") || exists("test/conftest.py")) return true;

  const pyproject = readText(path.join(cwd, "pyproject.toml"));
  // A [tool.pytest...] section, a quoted dependency such as "pytest>=8", or a Poetry line such as pytest = "^8".
  if (/\[tool\.pytest/.test(pyproject) || /["']pytest(?![\w.-])/.test(pyproject) || /^\s*pytest\s*=/m.test(pyproject)) return true;

  if (/^\[(?:tool:)?pytest\]/m.test(readText(path.join(cwd, "setup.cfg")))) return true;
  if (/^\[(?:tool:)?pytest\]/m.test(readText(path.join(cwd, "tox.ini")))) return true;
  if (/^\s*pytest\s*=/m.test(readText(path.join(cwd, "Pipfile")))) return true;
  return requirementsFiles(cwd).some((name) => /^\s*pytest(?![\w.-])/im.test(readText(path.join(cwd, name))));
}

export interface FindPythonOptions {
  platform?: NodeJS.Platform;
  /** Whether pytest runs with the given Python, started in the project folder. Defaults to trying it. */
  pytestWorks?: (python: string, cwd: string) => boolean;
  /** Whether running this command starts a working Python. Defaults to trying `<command> --version`. */
  works?: (command: string) => boolean;
}

function runsPytest(python: string, cwd: string): boolean {
  // A project's own interpreter is given relative to the project; start it from where it really is.
  const program = /[\\/]/.test(python) ? path.resolve(cwd, python) : python;
  return spawnSync(program, ["-m", "pytest", "--version"], { cwd, stdio: "ignore", timeout: 20_000 }).status === 0;
}

function runsPython(command: string): boolean {
  const result = spawnSync(command, ["--version"], { stdio: "ignore", timeout: 5000 });
  return result.status === 0;
}

/**
 * The Python to run the project's tools with: its own virtual environment (.venv or venv) if it has one, else the
 * first of python3 and python that works. On Windows, python3 is usually a stub that opens the Store rather than
 * a Python, so python, then the py launcher, are tried instead. Undefined when none works.
 */
export function findPython(cwd: string, options: FindPythonOptions = {}): string | undefined {
  const platform = options.platform ?? process.platform;
  const works = options.works ?? runsPython;

  for (const folder of [".venv", "venv"]) {
    const interpreter = platform === "win32" ? path.join(folder, "Scripts", "python.exe") : path.join(folder, "bin", "python");
    if (fs.existsSync(path.join(cwd, interpreter))) return interpreter;
  }
  return (platform === "win32" ? ["python", "py"] : ["python3", "python"]).find((command) => works(command));
}

/**
 * The commands BugZero runs in a Python project that sets none: the tests, with pytest, when the project clearly
 * uses it and pytest can really be run. (Without that, the run would fail on a missing install, which is not
 * something the model could fix.) Undefined for anything else, including a folder that is also a Node.js
 * project, which keeps its scripts.
 */
export function defaultPythonCommands(cwd: string, options: FindPythonOptions = {}): StepCommands | undefined {
  if (hasPackageJson(cwd) || !isPythonProject(cwd) || !usesPytest(cwd)) return undefined;
  const python = findPython(cwd, options);
  if (python === undefined || !(options.pytestWorks ?? runsPytest)(python, cwd)) return undefined;
  return { test: `${python} -m pytest` };
}
