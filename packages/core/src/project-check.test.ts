import fs from "fs";
import os from "os";
import path from "path";
import type { StepCommands } from "@opspilot/analyzers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertProject, projectPackageManager } from "./project-check";

describe("assertProject", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-project-check-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const addPackageJson = () => fs.writeFileSync(path.join(tmpDir, "package.json"), "{}", "utf-8");

  it("accepts a folder with a package.json", () => {
    addPackageJson();

    expect(() => assertProject(tmpDir)).not.toThrow();
    expect(() => assertProject(tmpDir, {})).not.toThrow();
  });

  it("accepts a folder with no package.json once a command is set", () => {
    expect(() => assertProject(tmpDir, { build: "make" })).not.toThrow();
    expect(() => assertProject(tmpDir, { lint: false, test: "pytest" })).not.toThrow();
  });

  it("stops at a folder with no package.json and no command, and says what to do", () => {
    const error = (() => {
      try {
        assertProject(tmpDir);
      } catch (e) {
        return (e as Error).message;
      }
      return "";
    })();

    expect(error).toContain("No package.json found");
    expect(error).toContain(tmpDir);
    expect(error).toContain("Node.js project");
    expect(error).toContain('"commands" in .bugzerorc');
  });

  it.each([[{}], [{ build: false, lint: false, test: false }], [undefined]] as [StepCommands | undefined][])(
    "does not count %j as a command",
    (commands) => {
      expect(() => assertProject(tmpDir, commands)).toThrow("No package.json found");
    }
  );
});

describe("projectPackageManager", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-project-manager-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("names the package manager of a Node project", () => {
    fs.writeFileSync(path.join(tmpDir, "package.json"), "{}");
    fs.writeFileSync(path.join(tmpDir, "pnpm-lock.yaml"), "");

    expect(projectPackageManager(tmpDir)).toBe("pnpm");
  });

  it("is none when there is no package.json, even if a stray lockfile is there", () => {
    fs.writeFileSync(path.join(tmpDir, "yarn.lock"), "");

    expect(projectPackageManager(tmpDir)).toBe("none");
  });
});
