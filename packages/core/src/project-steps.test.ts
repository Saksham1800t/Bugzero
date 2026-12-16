import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { describeProject } from "./project-steps";

const goInstalled = spawnSync("go", ["version"]).status === 0;

describe("describeProject", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-steps-test-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const write = (name: string, text: string) => fs.writeFileSync(path.join(dir, name), text);
  const stepOf = (summary: ReturnType<typeof describeProject>, name: string) => summary.steps.find((step) => step.step === name);

  it("lists the package.json scripts a Node.js project will run, with its package manager", () => {
    write("package.json", JSON.stringify({ name: "p", scripts: { build: "tsc", test: "vitest run" } }));
    write("pnpm-lock.yaml", "");

    const summary = describeProject(dir);

    expect(summary.packageManager).toBe("pnpm");
    expect(stepOf(summary, "build")).toEqual({ step: "build", command: "pnpm run build", source: "script" });
    expect(stepOf(summary, "test")).toEqual({ step: "test", command: "pnpm run test", source: "script" });
    expect(stepOf(summary, "lint")).toEqual({ step: "lint", skipped: "none", source: "none" });
  });

  it("puts the commands in .bugzerorc ahead of the scripts, and says when a step is switched off", () => {
    write("package.json", JSON.stringify({ name: "p", scripts: { build: "tsc", test: "vitest run" } }));

    const summary = describeProject(dir, { build: "make", test: false });

    expect(stepOf(summary, "build")).toEqual({ step: "build", command: "make", source: "bugzerorc" });
    expect(stepOf(summary, "test")).toEqual({ step: "test", skipped: "off", source: "bugzerorc" });
  });

  it.skipIf(!goInstalled)("knows the usual commands of a Go project (when Go is installed)", () => {
    write("go.mod", "module example.com/p\n\ngo 1.22\n");

    const summary = describeProject(dir);

    expect(summary.kind).toBe("Go");
    expect(summary.packageManager).toBe("none");
    expect(stepOf(summary, "build")?.source).toBe("default");
    expect(stepOf(summary, "build")?.command).toContain("go");
  });

  it("finds nothing to run in a folder that is not a project, without failing", () => {
    const summary = describeProject(dir);

    expect(summary.steps.every((step) => step.skipped === "none")).toBe(true);
  });

  it("rejects a bad commands setting, like a run does", () => {
    expect(() => describeProject(dir, { deploy: "x" })).toThrow('"deploy" is not a step');
  });
});
