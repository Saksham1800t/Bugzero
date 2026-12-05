import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI with no API key. A stand-in for pytest keeps them free of any real Python tooling.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero in a Python project", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-python-test-"));
    write("pyproject.toml", "[tool.pytest.ini_options]\ntestpaths = ['tests']\n");
    write("tests/test_math.py", "def test_add():\n    assert 1 + 2 == 4\n");
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(name: string, content: string) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }

  function bugzero(...args: string[]) {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "" };
    const result = spawnSync(process.execPath, [CLI, ...args, "--path", dir], { encoding: "utf8", env, timeout: 60_000 });
    return { stdout: result.stdout, stderr: result.stderr, status: result.status };
  }

  // The "test" command is replaced, so no pytest is needed; what the real default would be is checked in unit tests.
  const fakePytest = `node -e "console.error('tests/test_math.py::test_add'); console.error('FAILED tests/test_math.py::test_add - assert 3 == 4'); process.exit(1)"`;

  it("is recognised, and a missing test setup is explained", () => {
    fs.rmSync(path.join(dir, "pyproject.toml"));
    write("setup.py", "");

    const result = bugzero("hunt", "--no-ai-report");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("looks like a Python project");
    expect(result.stderr).toContain("pytest");
  });

  it("is reported as python, with no package manager", () => {
    write(".bugzerorc", JSON.stringify({ commands: { test: fakePytest } }));

    const json = JSON.parse(bugzero("hunt", "--no-ai-report", "--json").stdout);

    expect(json.framework).toBe("python");
    expect(json.packageManager).toBe("none");
    expect(json.steps.test.status).toBe("failed");
  });

  it("rescue counts the pytest failure and shows the model the test file", () => {
    write(".bugzerorc", JSON.stringify({ commands: { test: fakePytest } }));

    const result = bugzero("rescue", "--print-prompt");

    expect(result.status).toBe(0);
    expect(result.stderr).toContain("Detected 1 error(s) (type: pytest)");
    expect(result.stdout).toContain("assert 1 + 2 == 4");
  });
});
