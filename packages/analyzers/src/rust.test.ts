import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultProjectCommands } from "./project-kinds";
import { defaultRustCommands, isRustProject } from "./rust";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-rust-test-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(relPath: string, content = "") {
  const target = path.join(dir, relPath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

describe("isRustProject", () => {
  it("recognises a Cargo.toml", () => {
    write("Cargo.toml", '[package]\nname = "hello"\n');

    expect(isRustProject(dir)).toBe(true);
  });

  it("does not take a Rust file alone for a project", () => {
    write("main.rs", "fn main() {}\n");

    expect(isRustProject(dir)).toBe(false);
  });

  it("is false for an empty folder", () => {
    expect(isRustProject(dir)).toBe(false);
  });
});

describe("defaultRustCommands", () => {
  const works = { works: () => true };

  it("checks the code, which is quicker than a full build, and runs the tests", () => {
    write("Cargo.toml", '[package]\nname = "hello"\n');

    expect(defaultRustCommands(dir, works)).toEqual({ build: "cargo check", test: "cargo test" });
  });

  it("sets no lint step, since clippy is an extra that many installs lack", () => {
    write("Cargo.toml", '[package]\nname = "hello"\n');

    expect(defaultRustCommands(dir, works)).not.toHaveProperty("lint");
  });

  it("sets nothing when cargo cannot be run", () => {
    write("Cargo.toml", '[package]\nname = "hello"\n');

    expect(defaultRustCommands(dir, { works: () => false })).toBeUndefined();
  });

  it("asks whether cargo works, only for a Rust project", () => {
    const asked: string[] = [];
    const ask = { works: (command: string) => (asked.push(command), true) };

    defaultRustCommands(dir, ask);
    expect(asked).toEqual([]);

    write("Cargo.toml", '[package]\nname = "hello"\n');
    defaultRustCommands(dir, ask);
    expect(asked).toEqual(["cargo"]);
  });

  it("sets nothing for a folder that is also a Node.js project, which keeps its scripts", () => {
    write("Cargo.toml", '[package]\nname = "hello"\n');
    write("package.json", "{}");

    expect(defaultRustCommands(dir, works)).toBeUndefined();
  });
});

describe("defaultProjectCommands with Rust", () => {
  const everything = {
    go: { works: () => true },
    rust: { works: () => true },
    python: { platform: "linux" as const, works: () => true, pytestWorks: () => true },
  };

  it("names Rust and what it runs", () => {
    write("Cargo.toml", '[package]\nname = "hello"\n');

    expect(defaultProjectCommands(dir, everything)).toEqual({
      kind: "Rust",
      commands: { build: "cargo check", test: "cargo test" },
    });
  });

  it("puts Go before Rust, and Rust before Python", () => {
    write("Cargo.toml", '[package]\nname = "hello"\n');
    write("pytest.ini", "[pytest]\n");
    expect(defaultProjectCommands(dir, everything)?.kind).toBe("Rust");

    write("go.mod", "module example.com/hello\n");
    expect(defaultProjectCommands(dir, everything)?.kind).toBe("Go");
  });

  it("offers only the steps asked for", () => {
    write("Cargo.toml", '[package]\nname = "hello"\n');

    expect(defaultProjectCommands(dir, { ...everything, steps: ["build"] })?.commands).toEqual({ build: "cargo check" });
  });
});
