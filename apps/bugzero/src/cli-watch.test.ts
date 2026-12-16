import { spawn, spawnSync, type ChildProcess } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 90_000 });

// These tests run the real built CLI and the real file system. The checks are commands set in .bugzerorc, so no
// package manager starts, and watch never contacts a model, so no key is set.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero watch", () => {
  let dir: string;
  let child: ChildProcess | undefined;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-watch-test-"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo" }));
    fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ commands: { build: "node check.js", lint: false, test: false } }));
    // The build passes once state.txt no longer says "broken".
    fs.writeFileSync(
      path.join(dir, "check.js"),
      `const fs = require("fs");
       if (fs.readFileSync("state.txt", "utf8").includes("broken")) { console.error("error: state.txt is still broken"); process.exit(1); }`
    );
    fs.writeFileSync(path.join(dir, "state.txt"), "broken\n");
  });

  afterEach(async () => {
    // The only process started here is the one watching.
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill();
      await new Promise((resolve) => child?.once("close", resolve));
    }
    child = undefined;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function start(...args: string[]) {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "" };
    child = spawn(process.execPath, [CLI, "watch", "--path", dir, ...args], { env });
    let out = "";
    child.stdout?.on("data", (chunk) => (out += chunk));
    child.stderr?.on("data", (chunk) => (out += chunk));
    return {
      output: () => out,
      /** Waits (really) until the output matches, or fails the test with what was printed. */
      async until(pattern: RegExp, seconds = 40) {
        for (let waited = 0; waited < seconds * 1000; waited += 100) {
          if (pattern.test(out)) return;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error(`Never saw ${pattern} in:\n${out}`);
      },
    };
  }

  it("is shown in the help, with its options", () => {
    expect(spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8" }).stdout).toContain("watch");
    const help = spawnSync(process.execPath, [CLI, "watch", "--help"], { encoding: "utf8" }).stdout;
    expect(help).toContain("--debounce <ms>");
    expect(help).toContain("--workspace <package>");
    expect(help).toContain("--path <dir>");
  });

  it.each(["abc", "-1", "70000", "1.5"])("rejects --debounce %s before watching anything", (value) => {
    const result = spawnSync(process.execPath, [CLI, "watch", "--path", dir, "--debounce", value], { encoding: "utf8", timeout: 30_000 });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("--debounce must be a whole number of milliseconds");
  });

  it("checks at once, checks again when a file is saved, and sends and writes nothing else", async () => {
    const watching = start("--debounce", "100");

    await watching.until(/Build: ❌ Failed/);
    await watching.until(/Watching for changes/);
    expect(watching.output()).toContain("state.txt is still broken");
    expect(watching.output()).toContain("Nothing is sent to an AI model");

    // On macOS a change made in the first instant after a watch starts can be missed, so let it settle.
    await new Promise((resolve) => setTimeout(resolve, 500));

    fs.writeFileSync(path.join(dir, "state.txt"), "fixed\n");

    await watching.until(/state\.txt changed, checking/);
    await watching.until(/Build: ✅ Passed/);
    await watching.until(/All checks passed/);
    expect(fs.existsSync(path.join(dir, "bugzero-report.md"))).toBe(false);
  });

  it("stops on Ctrl+C-style termination, saying so", async () => {
    const watching = start("--debounce", "100");
    await watching.until(/Watching for changes/);

    child?.kill("SIGINT");
    const code = await new Promise<number | null>((resolve) => child?.once("close", resolve));

    // On Windows a signal ends the process without running its handler, so only the exit is checked there.
    if (process.platform !== "win32") {
      expect(code).toBe(0);
      expect(watching.output()).toContain("Stopped watching.");
    }
  });
});
