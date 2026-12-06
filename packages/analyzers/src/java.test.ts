import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultJavaCommands, isJavaProject } from "./java";
import { defaultProjectCommands } from "./project-kinds";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-java-test-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(relPath: string, content = "") {
  const target = path.join(dir, relPath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

describe("isJavaProject", () => {
  it.each(["pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts"])("recognises %s", (file) => {
    write(file, "");

    expect(isJavaProject(dir)).toBe(true);
  });

  it("does not take a Java file alone for a project", () => {
    write("src/Main.java", "class Main {}\n");

    expect(isJavaProject(dir)).toBe(false);
  });

  it("is false for an empty folder", () => {
    expect(isJavaProject(dir)).toBe(false);
  });
});

describe("defaultJavaCommands with Maven", () => {
  const installed = { platform: "linux" as const, works: (command: string) => command === "mvn" };

  it("compiles the main and test code, then runs the tests, quietly and without colour", () => {
    write("pom.xml", "<project/>");

    expect(defaultJavaCommands(dir, installed)).toEqual({ build: "mvn -B -q test-compile", test: "mvn -B -q test" });
  });

  it("sets no lint step", () => {
    write("pom.xml", "<project/>");

    expect(defaultJavaCommands(dir, installed)).not.toHaveProperty("lint");
  });

  it("uses the project's wrapper when it runs", () => {
    write("pom.xml", "<project/>");
    write("mvnw", "#!/bin/sh\n");

    expect(defaultJavaCommands(dir, { platform: "linux", works: () => true })).toEqual({
      build: "./mvnw -B -q test-compile",
      test: "./mvnw -B -q test",
    });
  });

  it("uses mvnw.cmd on Windows", () => {
    write("pom.xml", "<project/>");
    write("mvnw.cmd", "");
    write("mvnw", "");

    expect(defaultJavaCommands(dir, { platform: "win32", works: () => true })?.build).toBe("mvnw.cmd -B -q test-compile");
  });

  it("falls back to mvn when the wrapper does not run", () => {
    write("pom.xml", "<project/>");
    write("mvnw", "#!/bin/sh\n");

    expect(defaultJavaCommands(dir, installed)?.build).toBe("mvn -B -q test-compile");
  });

  it("sets nothing when neither the wrapper nor mvn runs", () => {
    write("pom.xml", "<project/>");
    write("mvnw", "");

    expect(defaultJavaCommands(dir, { platform: "linux", works: () => false })).toBeUndefined();
  });

  it("does not try a wrapper that is not there", () => {
    write("pom.xml", "<project/>");
    const asked: string[] = [];

    defaultJavaCommands(dir, { platform: "linux", works: (command) => (asked.push(command), true) });

    expect(asked).toEqual(["mvn"]);
  });
});

describe("defaultJavaCommands with Gradle", () => {
  const installed = { platform: "linux" as const, works: (command: string) => command === "gradle" };

  it("compiles the main and test code, quietly, then runs the tests with their failures shown", () => {
    write("build.gradle", "");

    expect(defaultJavaCommands(dir, installed)).toEqual({
      build: "gradle --console=plain -q compileJava compileTestJava",
      test: "gradle --console=plain test",
    });
  });

  it("recognises a Kotlin build script", () => {
    write("build.gradle.kts", "");

    expect(defaultJavaCommands(dir, installed)?.test).toBe("gradle --console=plain test");
  });

  it("uses the project's wrapper when it runs", () => {
    write("build.gradle", "");
    write("gradlew", "#!/bin/sh\n");

    expect(defaultJavaCommands(dir, { platform: "linux", works: () => true })?.test).toBe("./gradlew --console=plain test");
  });

  it("uses gradlew.bat on Windows", () => {
    write("build.gradle", "");
    write("gradlew.bat", "");

    expect(defaultJavaCommands(dir, { platform: "win32", works: () => true })?.build).toBe(
      "gradlew.bat --console=plain -q compileJava compileTestJava"
    );
  });

  it("falls back to gradle when the wrapper does not run", () => {
    write("settings.gradle", "");
    write("gradlew", "");

    expect(defaultJavaCommands(dir, installed)?.test).toBe("gradle --console=plain test");
  });

  it("sets nothing when neither the wrapper nor gradle runs", () => {
    write("build.gradle", "");

    expect(defaultJavaCommands(dir, { platform: "linux", works: () => false })).toBeUndefined();
  });
});

describe("defaultJavaCommands in general", () => {
  it("prefers Maven when a folder has both, and Gradle when Maven cannot run", () => {
    write("pom.xml", "<project/>");
    write("build.gradle", "");

    expect(defaultJavaCommands(dir, { platform: "linux", works: () => true })?.test).toBe("mvn -B -q test");
    expect(defaultJavaCommands(dir, { platform: "linux", works: (command) => command === "gradle" })?.test).toBe(
      "gradle --console=plain test"
    );
  });

  it("asks nothing for a folder that is not a Java project", () => {
    const asked: string[] = [];

    expect(defaultJavaCommands(dir, { works: (command) => (asked.push(command), true) })).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it("sets nothing for a folder that is also a Node.js project, which keeps its scripts", () => {
    write("pom.xml", "<project/>");
    write("package.json", "{}");

    expect(defaultJavaCommands(dir, { platform: "linux", works: () => true })).toBeUndefined();
  });
});

describe("defaultProjectCommands with Java", () => {
  const everything = {
    go: { works: () => true },
    rust: { works: () => true },
    java: { platform: "linux" as const, works: () => true },
    python: { platform: "linux" as const, works: () => true, pytestWorks: () => true },
  };

  it("names Java and what it runs", () => {
    write("pom.xml", "<project/>");

    expect(defaultProjectCommands(dir, everything)).toEqual({
      kind: "Java",
      commands: { build: "mvn -B -q test-compile", test: "mvn -B -q test" },
    });
  });

  it("puts Go and Rust before Java, and Java before Python", () => {
    write("pom.xml", "<project/>");
    write("pytest.ini", "[pytest]\n");
    expect(defaultProjectCommands(dir, everything)?.kind).toBe("Java");

    write("Cargo.toml", '[package]\nname = "x"\n');
    expect(defaultProjectCommands(dir, everything)?.kind).toBe("Rust");

    write("go.mod", "module example.com/x\n");
    expect(defaultProjectCommands(dir, everything)?.kind).toBe("Go");
  });

  it("offers only the steps asked for", () => {
    write("pom.xml", "<project/>");

    expect(defaultProjectCommands(dir, { ...everything, steps: ["test"] })?.commands).toEqual({ test: "mvn -B -q test" });
  });
});
