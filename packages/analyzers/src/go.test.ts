import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultGoCommands, isGoProject } from "./go";
import { defaultProjectCommands } from "./project-kinds";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-go-test-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(relPath: string, content = "") {
  const target = path.join(dir, relPath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

describe("isGoProject", () => {
  it.each(["go.mod", "go.work"])("recognises %s", (file) => {
    write(file, "module example.com/hello\n");

    expect(isGoProject(dir)).toBe(true);
  });

  it("does not take a Go file alone for a project", () => {
    write("main.go", "package main\n");

    expect(isGoProject(dir)).toBe(false);
  });

  it("is false for an empty folder", () => {
    expect(isGoProject(dir)).toBe(false);
  });
});

describe("defaultGoCommands", () => {
  const works = { works: () => true };

  it("builds and tests the whole module", () => {
    write("go.mod", "module example.com/hello\n");

    expect(defaultGoCommands(dir, works)).toEqual({ build: "go build ./...", test: "go test ./..." });
  });

  it("sets no lint step, since vet can fail a project that builds and passes", () => {
    write("go.mod", "module example.com/hello\n");

    expect(defaultGoCommands(dir, works)).not.toHaveProperty("lint");
  });

  it("sets nothing when Go cannot be run", () => {
    write("go.mod", "module example.com/hello\n");

    expect(defaultGoCommands(dir, { works: () => false })).toBeUndefined();
  });

  it("asks whether the go command works, only for a Go project", () => {
    const asked: string[] = [];
    const ask = { works: (command: string) => (asked.push(command), true) };

    defaultGoCommands(dir, ask);
    expect(asked).toEqual([]);

    write("go.mod", "module example.com/hello\n");
    defaultGoCommands(dir, ask);
    expect(asked).toEqual(["go"]);
  });

  it("sets nothing for a folder that is also a Node.js project, which keeps its scripts", () => {
    write("go.mod", "module example.com/hello\n");
    write("package.json", "{}");

    expect(defaultGoCommands(dir, works)).toBeUndefined();
  });

  it("sets nothing for a folder that is not a Go project", () => {
    expect(defaultGoCommands(dir, works)).toBeUndefined();
  });
});

describe("defaultProjectCommands", () => {
  const everything = { go: { works: () => true }, python: { platform: "linux" as const, works: () => true, pytestWorks: () => true } };

  it("names the kind of project and what it runs", () => {
    write("go.mod", "module example.com/hello\n");

    expect(defaultProjectCommands(dir, everything)).toEqual({
      kind: "Go",
      commands: { build: "go build ./...", test: "go test ./..." },
    });
  });

  it("knows Python projects too", () => {
    write("pytest.ini", "[pytest]\n");

    expect(defaultProjectCommands(dir, everything)).toEqual({ kind: "Python", commands: { test: "python3 -m pytest" } });
  });

  it("prefers Go for a folder that is both, since go.mod is the stronger sign", () => {
    write("go.mod", "module example.com/hello\n");
    write("pytest.ini", "[pytest]\n");

    expect(defaultProjectCommands(dir, everything)?.kind).toBe("Go");
  });

  it("is undefined for a folder of neither kind", () => {
    expect(defaultProjectCommands(dir, everything)).toBeUndefined();
  });

  it("offers only the steps asked for", () => {
    write("go.mod", "module example.com/hello\n");

    expect(defaultProjectCommands(dir, { ...everything, steps: ["test"] })?.commands).toEqual({ test: "go test ./..." });
    expect(defaultProjectCommands(dir, { ...everything, steps: ["lint"] })).toBeUndefined();
  });

  it("does not go looking for pytest when the tests are not wanted", () => {
    write("pytest.ini", "[pytest]\n");
    const asked: string[] = [];
    const python = { ...everything.python, pytestWorks: () => (asked.push("pytest"), true) };

    expect(defaultProjectCommands(dir, { ...everything, python, steps: ["build"] })).toBeUndefined();
    expect(asked).toEqual([]);
  });
});
