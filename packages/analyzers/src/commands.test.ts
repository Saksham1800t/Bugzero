import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runBuild } from "./build";
import { planFocusedTests, runFocusedTests } from "./focused-tests";
import { runLint } from "./lint";
import { runValidationPipeline } from "./pipeline";
import { runTests } from "./test";

vi.setConfig({ testTimeout: 60_000 });

// Real commands in a real folder: these check what actually runs when a project sets its own commands.
describe("custom commands", () => {
  let dir: string;

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-commands-test-"));
    // Records which steps ran, in order, and fails when asked to
    write("step.js", `const fs = require("fs");
const [name, outcome] = process.argv.slice(2);
fs.appendFileSync("ran.txt", name + "\\n");
if (outcome === "fail") { console.error(name + " exploded"); process.exit(1); }
console.log(name + " ok");
`);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(relPath: string, content: string) {
    const target = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    return target;
  }

  const withScripts = (scripts: Record<string, string>) => write("package.json", JSON.stringify({ name: "demo", scripts }));
  const ran = () => (fs.existsSync(path.join(dir, "ran.txt")) ? fs.readFileSync(path.join(dir, "ran.txt"), "utf8").trim().split("\n") : []);
  const logged = () => vi.mocked(console.log).mock.calls.flat().join("\n");

  /** A command-line tool installed in the project, the way `tsc` or `jest` would be. */
  function installTool(name: string, script: string) {
    write(`tools/${name}.js`, script);
    if (process.platform === "win32") {
      write(`node_modules/.bin/${name}.cmd`, `@node "%~dp0\\..\\..\\tools\\${name}.js" %*\r\n`);
    } else {
      const shim = write(`node_modules/.bin/${name}`, `#!/bin/sh\nexec node "$(dirname "$0")/../../tools/${name}.js" "$@"\n`);
      fs.chmodSync(shim, 0o755);
    }
  }

  it("runs the commands instead of the scripts, in the usual order", async () => {
    withScripts({ build: "node step.js script-build", lint: "node step.js script-lint", test: "node step.js script-test" });

    const result = await runValidationPipeline(dir, {
      commands: { test: "node step.js my-test", build: "node step.js my-build", lint: "node step.js my-lint" },
    });

    expect(result.success).toBe(true);
    expect(ran()).toEqual(["my-build", "my-lint", "my-test"]);
  });

  it("uses the script for a step that has no command", async () => {
    withScripts({ build: "node step.js script-build", test: "node step.js script-test" });

    await runValidationPipeline(dir, { commands: { test: "node step.js my-test" } });

    expect(ran()).toEqual(["script-build", "my-test"]);
  });

  it("runs a command for a step that has no script", async () => {
    withScripts({});

    await runValidationPipeline(dir, { commands: { lint: "node step.js my-lint" } });

    expect(ran()).toEqual(["my-lint"]);
  });

  it("skips a step turned off with false, even when there is a script", async () => {
    withScripts({ build: "node step.js script-build", lint: "node step.js script-lint fail" });

    const result = await runValidationPipeline(dir, { commands: { lint: false } });

    expect(result.success).toBe(true);
    expect(ran()).toEqual(["script-build"]);
    expect(logged()).toContain("Skipping lint: turned off in .bugzerorc");
  });

  it("stops at a command that fails, naming the step and returning its output", async () => {
    withScripts({ test: "node step.js script-test" });

    const result = await runValidationPipeline(dir, { commands: { build: "node step.js my-build fail" } });

    expect(result).toMatchObject({ success: false, step: "build" });
    expect(result.output).toContain("my-build exploded");
    expect(ran()).toEqual(["my-build"]);
  });

  it("says which command it is running", async () => {
    withScripts({});

    await runValidationPipeline(dir, { commands: { build: "node step.js my-build" } });

    expect(logged()).toContain("Running build: node step.js my-build");
  });

  it("warns when every step is turned off", async () => {
    withScripts({ build: "node step.js script-build" });

    const result = await runValidationPipeline(dir, { commands: { build: false, lint: false, test: false } });

    expect(result.success).toBe(true);
    expect(ran()).toEqual([]);
    expect(vi.mocked(console.warn).mock.calls.flat().join(" ")).toContain("nothing to validate");
  });

  it("applies to running one step too, marking a step that is turned off", async () => {
    withScripts({ build: "node step.js script-build", lint: "node step.js script-lint" });
    const options = { commands: { build: "node step.js my-build", lint: false as const } };

    expect(await runBuild(dir, options)).toMatchObject({ success: true });
    expect(await runLint(dir, options)).toEqual({ success: true, output: "", skipped: true, disabled: true });
    expect(await runTests(dir, options)).toEqual({ success: true, output: "", skipped: true });
    expect(ran()).toEqual(["my-build"]);
  });

  it("finds tools installed in the project, as a package.json script would", async () => {
    withScripts({});
    installTool("my-checker", 'console.log("checked " + process.argv.slice(2).join(","))');

    const result = await runBuild(dir, { commands: { build: "my-checker --all" } });

    expect(result.success).toBe(true);
    expect(result.output).toContain("checked --all");
  });

  it("stops a command that runs past the time limit", async () => {
    withScripts({});

    const result = await runBuild(dir, { commands: { build: 'node -e "setInterval(() => {}, 1000)"' }, timeoutMs: 1500 });

    expect(result).toMatchObject({ success: false, timedOut: true });
  });

  describe("in a folder with no package.json", () => {
    it("runs the commands that are set and says that the others have none", async () => {
      const result = await runValidationPipeline(dir, { commands: { test: "node step.js my-test" } });

      expect(result.success).toBe(true);
      expect(ran()).toEqual(["my-test"]);
      expect(logged()).toContain('Skipping build: no command for it in .bugzerorc.');
      expect(logged()).not.toContain("package.json");
    });

    it("marks a step with no command, so reports do not blame a missing script", async () => {
      expect(await runBuild(dir, { commands: { test: "node step.js my-test" } })).toEqual({
        success: true,
        output: "",
        skipped: true,
        noCommand: true,
      });
    });

    it("still stops at the first failing command", async () => {
      const result = await runValidationPipeline(dir, {
        commands: { build: "node step.js my-build", lint: "node step.js my-lint fail", test: "node step.js my-test" },
      });

      expect(result).toMatchObject({ success: false, step: "lint" });
      expect(ran()).toEqual(["my-build", "my-lint"]);
    });

    it("warns when there is nothing to run", async () => {
      await runValidationPipeline(dir, { commands: { build: false } });

      expect(vi.mocked(console.warn).mock.calls.flat().join(" ")).toContain("nothing to validate");
    });
  });

  describe("re-running only the failing tests", () => {
    beforeEach(() => {
      withScripts({ test: "node step.js script-test" });
      write("src/a.test.ts", "");
      installTool("jest", 'console.log("jest got " + process.argv.slice(2).join(" "))');
    });

    it("adds the failing files to a test command that is plainly Jest or Vitest", async () => {
      const plan = planFocusedTests(dir, "FAIL src/a.test.ts", "jest --ci");

      expect(plan).toMatchObject({ runner: "jest", command: 'jest --ci "src/a.test.ts"' });
      const result = await runFocusedTests(plan!, dir);
      expect(result.output).toContain("jest got --ci src/a.test.ts");
    });

    it.each(["node step.js my-test", "npm test", "jest && echo done"])(
      "does not guess how to narrow another command: %s",
      (command) => {
        expect(planFocusedTests(dir, "FAIL src/a.test.ts", command)).toBeNull();
      }
    );

    it("does not use the script when the test step is turned off", () => {
      withScripts({ test: "jest" });

      expect(planFocusedTests(dir, "FAIL src/a.test.ts", false)).toBeNull();
    });
  });
});
