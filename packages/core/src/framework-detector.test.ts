import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectFramework } from "./framework-detector";

function writeFile(dir: string, name: string, content = "") {
  fs.writeFileSync(path.join(dir, name), content, "utf-8");
}

describe("detectFramework", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-framework-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it.each([
    ["next.config.js", "nextjs"],
    ["nest-cli.json", "nestjs"],
    ["vite.config.ts", "vite"],
    ["remix.config.js", "remix"],
    ["astro.config.mjs", "astro"],
    ["svelte.config.js", "sveltekit"],
    ["nuxt.config.ts", "nuxt"],
  ] as const)("detects %s as %s", (file, expected) => {
    writeFile(tmpDir, file);
    expect(detectFramework(tmpDir)).toBe(expected);
  });

  it("detects create-react-app from package.json dependencies", () => {
    writeFile(tmpDir, "package.json", JSON.stringify({ dependencies: { "react-scripts": "5.0.0" } }));
    expect(detectFramework(tmpDir)).toBe("create-react-app");
  });

  it("detects angular from package.json dependencies", () => {
    writeFile(tmpDir, "package.json", JSON.stringify({ dependencies: { "@angular/core": "17.0.0" } }));
    expect(detectFramework(tmpDir)).toBe("angular");
  });

  it("falls back to typescript when only tsconfig.json is present", () => {
    writeFile(tmpDir, "tsconfig.json", "{}");
    expect(detectFramework(tmpDir)).toBe("typescript");
  });

  it("returns unknown for an empty project directory", () => {
    expect(detectFramework(tmpDir)).toBe("unknown");
  });

  it("does not throw on malformed package.json and falls through instead", () => {
    writeFile(tmpDir, "package.json", "{ not valid json");
    writeFile(tmpDir, "tsconfig.json", "{}");

    expect(() => detectFramework(tmpDir)).not.toThrow();
    expect(detectFramework(tmpDir)).toBe("typescript");
  });

  it("prefers config-file detection over package.json dependency detection", () => {
    writeFile(tmpDir, "vite.config.ts");
    writeFile(tmpDir, "package.json", JSON.stringify({ dependencies: { "react-scripts": "5.0.0" } }));

    expect(detectFramework(tmpDir)).toBe("vite");
  });
});

describe("detectFramework for Python", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-framework-python-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it.each(["pyproject.toml", "setup.py", "requirements.txt"])("detects a folder with %s as python", (file) => {
    writeFile(tmpDir, file);

    expect(detectFramework(tmpDir)).toBe("python");
  });

  it("leaves a Node.js project alone, even one that has a Python file", () => {
    writeFile(tmpDir, "package.json", "{}");
    writeFile(tmpDir, "requirements.txt");

    expect(detectFramework(tmpDir)).toBe("unknown");
  });
});

describe("detectFramework for Go", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-framework-go-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("detects a folder with go.mod as go", () => {
    writeFile(tmpDir, "go.mod", "module example.com/hello\n");

    expect(detectFramework(tmpDir)).toBe("go");
  });

  it("prefers go over python for a folder that is both", () => {
    writeFile(tmpDir, "go.mod", "module example.com/hello\n");
    writeFile(tmpDir, "requirements.txt");

    expect(detectFramework(tmpDir)).toBe("go");
  });

  it("leaves a Node.js project alone", () => {
    writeFile(tmpDir, "package.json", "{}");
    writeFile(tmpDir, "go.mod", "module example.com/hello\n");

    expect(detectFramework(tmpDir)).toBe("unknown");
  });
});

describe("detectFramework for Rust", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-framework-rust-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("detects a folder with Cargo.toml as rust", () => {
    writeFile(tmpDir, "Cargo.toml", '[package]\nname = "hello"\n');

    expect(detectFramework(tmpDir)).toBe("rust");
  });

  it("puts go before rust, and rust before python", () => {
    writeFile(tmpDir, "Cargo.toml", '[package]\nname = "hello"\n');
    writeFile(tmpDir, "requirements.txt");
    expect(detectFramework(tmpDir)).toBe("rust");

    writeFile(tmpDir, "go.mod", "module example.com/hello\n");
    expect(detectFramework(tmpDir)).toBe("go");
  });

  it("leaves a Node.js project alone", () => {
    writeFile(tmpDir, "package.json", "{}");
    writeFile(tmpDir, "Cargo.toml", '[package]\nname = "hello"\n');

    expect(detectFramework(tmpDir)).toBe("unknown");
  });
});

describe("detectFramework for Java", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-framework-java-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it.each(["pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle"])("detects a folder with %s as java", (file) => {
    writeFile(tmpDir, file, "");

    expect(detectFramework(tmpDir)).toBe("java");
  });

  it("puts go and rust before java, and java before python", () => {
    writeFile(tmpDir, "pom.xml", "<project/>");
    writeFile(tmpDir, "requirements.txt");
    expect(detectFramework(tmpDir)).toBe("java");

    writeFile(tmpDir, "Cargo.toml", '[package]\nname = "hello"\n');
    expect(detectFramework(tmpDir)).toBe("rust");
  });

  it("leaves a Node.js project alone", () => {
    writeFile(tmpDir, "package.json", "{}");
    writeFile(tmpDir, "pom.xml", "<project/>");

    expect(detectFramework(tmpDir)).toBe("unknown");
  });
});
