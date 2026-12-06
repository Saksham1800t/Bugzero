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

  it("tells the owner of a Python project without a test setup what BugZero is missing", () => {
    fs.writeFileSync(path.join(tmpDir, "pyproject.toml"), '[project]\nname = "demo"\n');

    expect(() => assertProject(tmpDir)).toThrow("looks like a Python project");
    expect(() => assertProject(tmpDir)).toThrow("pytest");
    expect(() => assertProject(tmpDir)).toThrow('"commands" in .bugzerorc');
  });

  it("tells the owner of a Go project when Go cannot be run", () => {
    fs.writeFileSync(path.join(tmpDir, "go.mod"), "module example.com/hello\n");

    expect(() => assertProject(tmpDir)).toThrow("looks like a Go project");
    expect(() => assertProject(tmpDir)).toThrow("could not run the go command");
    expect(() => assertProject(tmpDir)).toThrow('"commands" in .bugzerorc');
  });

  it("accepts a Go project once it has a command", () => {
    fs.writeFileSync(path.join(tmpDir, "go.mod"), "module example.com/hello\n");

    expect(() => assertProject(tmpDir, { build: "go build ./..." })).not.toThrow();
  });

  it("tells the owner of a Rust project when cargo cannot be run", () => {
    fs.writeFileSync(path.join(tmpDir, "Cargo.toml"), '[package]\nname = "hello"\n');

    expect(() => assertProject(tmpDir)).toThrow("looks like a Rust project");
    expect(() => assertProject(tmpDir)).toThrow("could not run cargo");
    expect(() => assertProject(tmpDir)).toThrow('"commands" in .bugzerorc');
  });

  it("accepts a Rust project once it has a command", () => {
    fs.writeFileSync(path.join(tmpDir, "Cargo.toml"), '[package]\nname = "hello"\n');

    expect(() => assertProject(tmpDir, { test: "cargo nextest run" })).not.toThrow();
  });

  it("tells the owner of a Java project when Maven or Gradle cannot be run", () => {
    fs.writeFileSync(path.join(tmpDir, "pom.xml"), "<project/>");

    expect(() => assertProject(tmpDir)).toThrow("looks like a Java project");
    expect(() => assertProject(tmpDir)).toThrow("could not run Maven or Gradle");
    expect(() => assertProject(tmpDir)).toThrow('"commands" in .bugzerorc');
  });

  it("accepts a Java project once it has a command", () => {
    fs.writeFileSync(path.join(tmpDir, "build.gradle"), "");

    expect(() => assertProject(tmpDir, { test: "gradle test" })).not.toThrow();
  });

  it("says when pytest is set up but could not be run", () => {
    fs.writeFileSync(path.join(tmpDir, "pytest.ini"), "[pytest]\n");

    expect(() => assertProject(tmpDir)).toThrow("found pytest set up");
    expect(() => assertProject(tmpDir)).toThrow("could not run it");
    expect(() => assertProject(tmpDir)).toThrow('"commands" in .bugzerorc');
  });

  it("accepts a Python project once it has a command", () => {
    fs.writeFileSync(path.join(tmpDir, "pyproject.toml"), '[project]\nname = "demo"\n');

    expect(() => assertProject(tmpDir, { test: "python -m unittest" })).not.toThrow();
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
