import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 120_000 });

// A program that depends on bugzero, as one installed from npm: the package folder is linked into its node_modules,
// so what it imports is the built dist/ files and the package.json that would be published.
const PACKAGE = path.resolve(process.cwd(), "apps/bugzero");
const BUILT = fs.existsSync(path.join(PACKAGE, "dist", "lib.js"));
const TSC = path.resolve(process.cwd(), "node_modules/typescript/bin/tsc");

describe.skipIf(!BUILT)('import { hunt, rescue } from "bugzero"', () => {
  let consumer: string;

  beforeEach(() => {
    consumer = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-consumer-test-"));
    fs.mkdirSync(path.join(consumer, "node_modules"));
    fs.symlinkSync(PACKAGE, path.join(consumer, "node_modules", "bugzero"), "junction");
  });

  afterEach(() => {
    // Removes the link only, not the package it points to.
    fs.rmSync(path.join(consumer, "node_modules", "bugzero"), { recursive: true, force: true });
    fs.rmSync(consumer, { recursive: true, force: true });
  });

  const read = (...parts: string[]) => fs.readFileSync(path.join(PACKAGE, ...parts), "utf8");

  function typeCheck(source: string, moduleResolution: "node10" | "node16") {
    fs.writeFileSync(path.join(consumer, "use.ts"), source);
    const options =
      moduleResolution === "node16"
        ? { module: "node16", moduleResolution: "node16" }
        : { module: "commonjs", moduleResolution: "node10", ignoreDeprecations: "6.0" };
    fs.writeFileSync(
      path.join(consumer, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { ...options, strict: true, target: "es2022", noEmit: true, skipLibCheck: false, types: [] }, files: ["use.ts"] })
    );
    const args = [TSC, "-p", "tsconfig.json"];
    const result = spawnSync(process.execPath, args, { cwd: consumer, encoding: "utf8", timeout: 100_000 });
    return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
  }

  const usage = `
    import { hunt, rescue, JSON_SCHEMA_VERSION, type HuntResult, type RescueResult, type RescueOutcome, type StepStatus } from "bugzero";

    async function main() {
      const checked: HuntResult = await hunt({ path: ".", workspace: "web", timeoutSeconds: 60, aiReport: false, log: (line: string) => void line });
      const build: StepStatus = checked.steps.build.status;
      const version: 1 = checked.schemaVersion;

      const repaired: RescueResult = await rescue({ maxAttempts: 2, dryRun: true, maxTokens: 20000, triageModel: "deepseek/deepseek-chat", focusTests: false });
      const outcome: RescueOutcome = repaired.outcome;
      const files: string[] | undefined = repaired.fix?.files;
      const used: number | undefined = repaired.tokens?.total;
      return [build, version, outcome, files, used, JSON_SCHEMA_VERSION];
    }
    void main;
  `;

  it.each(["node10", "node16"] as const)("type-checks, under strict settings, with %s module resolution", (resolution) => {
    const result = typeCheck(usage, resolution);

    expect(result.output).toBe("");
    expect(result.ok).toBe(true);
  });

  it("rejects wrong use at compile time", () => {
    const bad = `
      import { hunt, rescue } from "bugzero";
      // @ts-expect-error the timeout is a number
      void hunt({ timeoutSeconds: "60" });
      // @ts-expect-error there is no such option
      void rescue({ maxAttemps: 2 });
      // @ts-expect-error aiReport belongs to hunt, not rescue
      void rescue({ aiReport: false });
      async function f() {
        const r = await hunt();
        // @ts-expect-error a step's status is not any string
        const s: "ok" = r.steps.build.status;
        return s;
      }
      void f;
    `;

    const result = typeCheck(bad, "node16");

    expect(result.output).toBe("");
    expect(result.ok).toBe(true);
  });

  it("is a library file with no command line in it: no shebang, and the binary is the other file", () => {
    expect(read("dist", "lib.js").startsWith("#!")).toBe(false);
    expect(read("dist", "index.js").startsWith("#!/usr/bin/env node")).toBe(true);
    const manifest = JSON.parse(read("package.json"));
    expect(manifest.main).toBe("./dist/lib.js");
    expect(manifest.types).toBe("./dist/lib.d.ts");
    expect(manifest.bin.bugzero).toBe("dist/index.js");
    expect(fs.existsSync(path.join(PACKAGE, "dist", "lib.d.ts"))).toBe(true);
  });

  it("has declarations that point at nothing outside the package", () => {
    expect(read("dist", "lib.d.ts")).not.toMatch(/@(opspilot|bugzero)\/|from ["']\.\.?\//);
  });

  it("can be required without running the command line, and has the two functions", () => {
    fs.writeFileSync(
      path.join(consumer, "use.js"),
      `const bugzero = require("bugzero");
       console.log(JSON.stringify({ keys: Object.keys(bugzero).sort(), hunt: typeof bugzero.hunt, rescue: typeof bugzero.rescue, version: bugzero.JSON_SCHEMA_VERSION }));`
    );

    const result = spawnSync(process.execPath, ["use.js", "--help"], { cwd: consumer, encoding: "utf8", timeout: 60_000 });

    expect(result.status).toBe(0);
    // The command line was not started: no help text, and the arguments given were not read.
    expect(result.stdout.trim()).toBe(JSON.stringify({ keys: ["JSON_SCHEMA_VERSION", "hunt", "rescue"], hunt: "function", rescue: "function", version: 1 }));
  });

  it("runs a check from a program that imports it", () => {
    fs.writeFileSync(path.join(consumer, "package.json"), JSON.stringify({ name: "demo" }));
    fs.writeFileSync(path.join(consumer, ".bugzerorc"), JSON.stringify({ commands: { build: "node -e 0", lint: false, test: false } }));
    fs.writeFileSync(
      path.join(consumer, "use.js"),
      `require("bugzero").hunt({ aiReport: false }).then((r) => console.log(JSON.stringify({ success: r.success, build: r.steps.build.status })));`
    );

    const result = spawnSync(process.execPath, ["use.js"], { cwd: consumer, encoding: "utf8", timeout: 60_000, env: { ...process.env, OPENROUTER_API_KEY: "" } });

    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({ success: true, build: "passed" });
  });
});
