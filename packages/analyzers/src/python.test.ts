import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultPythonCommands, findPython, isPythonProject, usesPytest } from "./python";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-python-test-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(relPath: string, content = "") {
  const target = path.join(dir, relPath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

describe("isPythonProject", () => {
  it.each(["pyproject.toml", "setup.py", "setup.cfg", "requirements.txt", "Pipfile", "pytest.ini", "tox.ini"])(
    "recognises %s",
    (file) => {
      write(file);

      expect(isPythonProject(dir)).toBe(true);
    }
  );

  it("recognises a requirements file with a suffix", () => {
    write("requirements-dev.txt", "pytest\n");

    expect(isPythonProject(dir)).toBe(true);
  });

  it("is false for a folder with none of them", () => {
    write("main.go");
    write("notes.txt");

    expect(isPythonProject(dir)).toBe(false);
  });

  it("does not take a Python file alone for a project", () => {
    write("script.py");

    expect(isPythonProject(dir)).toBe(false);
  });
});

describe("usesPytest", () => {
  it.each([
    ["pytest.ini", "[pytest]\n"],
    ["conftest.py", ""],
    ["tests/conftest.py", ""],
    ["pyproject.toml", "[tool.pytest.ini_options]\ntestpaths = ['tests']\n"],
    ["pyproject.toml", '[project]\ndependencies = ["requests"]\n[project.optional-dependencies]\ndev = ["pytest>=8"]\n'],
    ["pyproject.toml", '[tool.poetry.group.dev.dependencies]\npytest = "^8.0"\n'],
    ["setup.cfg", "[tool:pytest]\naddopts = -q\n"],
    ["tox.ini", "[pytest]\nminversion = 6.0\n"],
    ["requirements.txt", "requests\npytest==8.1.1\n"],
    ["requirements-dev.txt", "  pytest>=7\n"],
    ["Pipfile", '[dev-packages]\npytest = "*"\n'],
  ])("sees it in %s", (file, content) => {
    write(file, content);

    expect(usesPytest(dir)).toBe(true);
  });

  it.each([
    ["requirements.txt", "requests\npytest-cov-nothing-to-do-with-it-but-named-pytestlike\n"],
    ["requirements.txt", "# pytest is not used here\nrequests\n"],
    ["pyproject.toml", '[project]\nname = "demo"\ndependencies = ["requests"]\n'],
    ["setup.cfg", "[metadata]\nname = demo\n"],
  ])("does not see it in %s: %j", (file, content) => {
    write(file, content);

    expect(usesPytest(dir)).toBe(false);
  });

  it("is false for an empty folder", () => {
    expect(usesPytest(dir)).toBe(false);
  });
});

describe("findPython", () => {
  const usable = (...names: string[]) => (command: string) => names.includes(command);

  it("prefers the project's own virtual environment", () => {
    write(".venv/bin/python");

    expect(findPython(dir, { platform: "linux", works: usable("python3") })).toBe(path.join(".venv", "bin", "python"));
  });

  it("finds a virtual environment called venv, and the Windows layout", () => {
    write("venv/Scripts/python.exe");

    expect(findPython(dir, { platform: "win32", works: usable("python") })).toBe(path.join("venv", "Scripts", "python.exe"));
  });

  it("ignores a virtual environment folder that has no interpreter in it", () => {
    fs.mkdirSync(path.join(dir, ".venv"));

    expect(findPython(dir, { platform: "linux", works: usable("python3") })).toBe("python3");
  });

  it("tries python3 before python on Linux and macOS", () => {
    expect(findPython(dir, { platform: "linux", works: usable("python3", "python") })).toBe("python3");
    expect(findPython(dir, { platform: "darwin", works: usable("python") })).toBe("python");
  });

  it("tries python, then the py launcher, on Windows, where python3 is often a Store stub", () => {
    expect(findPython(dir, { platform: "win32", works: usable("python3", "python") })).toBe("python");
    expect(findPython(dir, { platform: "win32", works: usable("python3", "py") })).toBe("py");
  });

  it("is undefined when no Python works", () => {
    expect(findPython(dir, { platform: "linux", works: usable() })).toBeUndefined();
  });
});

describe("defaultPythonCommands", () => {
  const options = {
    platform: "linux" as const,
    works: (command: string) => command === "python3",
    pytestWorks: () => true,
  };

  it("runs pytest in a Python project that uses it", () => {
    write("pyproject.toml", "[tool.pytest.ini_options]\n");

    expect(defaultPythonCommands(dir, options)).toEqual({ test: "python3 -m pytest" });
  });

  it("uses the project's own interpreter when it has one", () => {
    write("pytest.ini", "[pytest]\n");
    write(".venv/bin/python");

    expect(defaultPythonCommands(dir, options)).toEqual({ test: `${path.join(".venv", "bin", "python")} -m pytest` });
  });

  it("sets nothing for a Python project that does not use pytest", () => {
    write("setup.py");

    expect(defaultPythonCommands(dir, options)).toBeUndefined();
  });

  it("sets nothing when the folder is a Node.js project too, which keeps its scripts", () => {
    write("package.json", "{}");
    write("pytest.ini", "[pytest]\n");

    expect(defaultPythonCommands(dir, options)).toBeUndefined();
  });

  it("sets nothing for a folder that is not a Python project", () => {
    write("conftest.py");

    expect(defaultPythonCommands(dir, options)).toBeUndefined();
  });

  it("asks whether pytest runs with the Python it chose, in the project folder", () => {
    write("pytest.ini", "[pytest]\n");
    const asked: string[][] = [];

    defaultPythonCommands(dir, { ...options, pytestWorks: (python, cwd) => (asked.push([python, cwd]), true) });

    expect(asked).toEqual([["python3", dir]]);
  });

  it("sets nothing when pytest is set up but is not installed for that Python", () => {
    write("pytest.ini", "[pytest]\n");

    expect(defaultPythonCommands(dir, { ...options, pytestWorks: () => false })).toBeUndefined();
  });

  it("sets nothing when there is no Python to run it with", () => {
    write("pytest.ini", "[pytest]\n");

    expect(defaultPythonCommands(dir, { platform: "linux", works: () => false })).toBeUndefined();
  });
});
