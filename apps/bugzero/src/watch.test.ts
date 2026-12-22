import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  describeChange,
  describeCheck,
  isIgnoredFolder,
  isIgnoredPath,
  MAX_OUTPUT_LINES,
  watchDirectory,
  watchProject,
  type CheckResult,
  type StartWatcher,
} from "./watch";

const passing: CheckResult = {
  build: { success: true, output: "" },
  lint: { success: true, output: "", skipped: true },
  test: { success: true, output: "" },
};

describe("isIgnoredPath", () => {
  it.each([
    "node_modules/left-pad/index.js",
    "dist/index.js",
    "dist",
    "build/out.js",
    "packages/a/dist/index.js",
    "packages\\a\\node_modules\\x\\y.js",
    ".git/index",
    ".git",
    ".next/cache/x",
    ".turbo/log",
    ".vscode/settings.json",
    "coverage/lcov.info",
    "target/debug/app",
    "__pycache__/x.pyc",
    "bugzero-report.md",
    "packages/a/bugzero-report.md",
    "src/index.ts.opspilot.bak",
    "src/index.ts.bugzero.bak",
    "src/index.ts~",
    "src/.index.ts.swp",
    "src/index.ts.tmp",
    "src/.#index.ts",
    "src/#index.ts#",
    ".DS_Store",
  ])("leaves out %s", (relative) => {
    expect(isIgnoredPath(relative)).toBe(true);
  });

  it.each([
    "src/index.ts",
    "package.json",
    ".env",
    ".bugzerorc",
    ".eslintrc.json",
    "src/env/config.ts",
    "src/build.ts",
    "src\\components\\Button.tsx",
    "README.md",
    "tests/dist-check.test.ts",
  ])("watches %s", (relative) => {
    expect(isIgnoredPath(relative)).toBe(false);
  });

  it("does not take an empty path for an ignored one", () => {
    expect(isIgnoredPath("")).toBe(false);
  });
});

describe("isIgnoredFolder", () => {
  it.each(["node_modules", "dist", "build", ".git", ".next", ".anything"])("leaves out the folder %s", (name) => {
    expect(isIgnoredFolder(name)).toBe(true);
  });

  it.each(["src", "packages", "env", "tests"])("watches the folder %s", (name) => {
    expect(isIgnoredFolder(name)).toBe(false);
  });
});

describe("describeChange", () => {
  it("says it is starting when nothing changed yet", () => {
    expect(describeChange([])).toBe("starting");
  });

  it("names up to three files, once each, with / separators", () => {
    expect(describeChange(["src\\a.ts"])).toBe("src/a.ts changed");
    expect(describeChange(["a.ts", "b.ts", "a.ts"])).toBe("a.ts, b.ts changed");
  });

  it("counts the files when there are more", () => {
    expect(describeChange(["a", "b", "c", "d"])).toBe("4 files changed");
  });
});

describe("describeCheck", () => {
  it("shows every step and says all passed", () => {
    const lines = describeCheck(passing, 1234).join("\n");

    expect(lines).toContain("Build: ✅ Passed");
    expect(lines).toContain("Lint : ⏭️  Skipped (no script)");
    expect(lines).toContain("Tests: ✅ Passed");
    expect(lines).toContain("✅ All checks passed (1.2s)");
  });

  it("shows what the first failing step said, and points to rescue", () => {
    const lines = describeCheck({ ...passing, build: { success: false, output: "src/a.ts(1,1): error TS2304\nsecond line" } }, 500).join("\n");

    expect(lines).toContain("Build: ❌ Failed");
    expect(lines).not.toContain("see report");
    expect(lines).toContain("| src/a.ts(1,1): error TS2304");
    expect(lines).toContain("| second line");
    expect(lines).toContain("bugzero rescue");
  });

  it("shows only the first failing step's output", () => {
    const lines = describeCheck(
      { build: { success: false, output: "BUILD-OUTPUT" }, lint: { success: true, output: "" }, test: { success: false, output: "TEST-OUTPUT" } },
      0
    ).join("\n");

    expect(lines).toContain("BUILD-OUTPUT");
    expect(lines).not.toContain("TEST-OUTPUT");
  });

  it("cuts a long output and says how much is left", () => {
    const output = Array.from({ length: MAX_OUTPUT_LINES + 10 }, (_, i) => `line ${i + 1}`).join("\n");

    const lines = describeCheck({ ...passing, test: { success: false, output } }, 0).join("\n");

    expect(lines).toContain(`| line ${MAX_OUTPUT_LINES}`);
    expect(lines).not.toContain(`| line ${MAX_OUTPUT_LINES + 1}`);
    expect(lines).toContain("10 more lines");
  });
});

describe("watchProject", () => {
  const DEBOUNCE = 300;
  let lines: string[];
  let emit: (relativePath: string | null) => void;
  let fail: (error: Error) => void;
  let close: ReturnType<typeof vi.fn>;
  let check: ReturnType<typeof vi.fn>;
  let startWatcher: StartWatcher;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T10:00:00"));
    lines = [];
    close = vi.fn();
    check = vi.fn(async () => passing);
    startWatcher = vi.fn((_dir, onChange, onError) => {
      emit = onChange;
      fail = onError;
      return { close };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const start = () => watchProject({ cwd: "/p", debounceMs: DEBOUNCE, check, startWatcher, log: (line) => lines.push(line) });
  const printed = () => lines.join("\n");
  const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it("checks once right away, and says it is watching", async () => {
    const handle = start();
    await handle.settled();

    expect(check).toHaveBeenCalledTimes(1);
    expect(startWatcher).toHaveBeenCalledWith("/p", expect.any(Function), expect.any(Function));
    expect(printed()).toContain("starting, checking");
    expect(printed()).toContain("All checks passed");
    expect(printed()).toContain("Watching for changes");
  });

  it("checks again only after the debounce has passed with no further change", async () => {
    const handle = start();
    await handle.settled();

    emit("src/a.ts");
    await tick(DEBOUNCE - 1);
    expect(check).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(check).toHaveBeenCalledTimes(2);
    expect(printed()).toContain("src/a.ts changed, checking");
    await handle.stop();
  });

  it("makes a burst of saves one run, each save putting the wait off", async () => {
    const handle = start();
    await handle.settled();

    for (const file of ["a.ts", "b.ts", "a.ts"]) {
      emit(file);
      await tick(DEBOUNCE - 50);
    }
    expect(check).toHaveBeenCalledTimes(1);
    await tick(50);

    expect(check).toHaveBeenCalledTimes(2);
    expect(printed()).toContain("a.ts, b.ts changed, checking");
    await handle.stop();
  });

  it("ignores changes to files that are not the project's", async () => {
    const handle = start();
    await handle.settled();

    emit("node_modules/x/index.js");
    emit("dist/index.js");
    emit("bugzero-report.md");
    emit("src/a.ts.opspilot.bak");
    emit("src/a.ts.bugzero.bak");
    await tick(DEBOUNCE * 3);

    expect(check).toHaveBeenCalledTimes(1);
    await handle.stop();
  });

  it("checks after a change whose file is not known", async () => {
    const handle = start();
    await handle.settled();

    emit(null);
    await tick(DEBOUNCE);

    expect(check).toHaveBeenCalledTimes(2);
    expect(printed()).toContain("a file changed");
    await handle.stop();
  });

  it("does not start a second run while one is going, and runs once more after it for changes made meanwhile", async () => {
    let finishFirst!: (result: CheckResult) => void;
    check.mockImplementationOnce(() => new Promise<CheckResult>((resolve) => (finishFirst = resolve)));
    const handle = start();

    emit("src/a.ts");
    emit("src/b.ts");
    await tick(DEBOUNCE * 5);
    expect(check).toHaveBeenCalledTimes(1);

    finishFirst(passing);
    await tick(0);
    expect(check).toHaveBeenCalledTimes(1);
    await tick(DEBOUNCE);

    expect(check).toHaveBeenCalledTimes(2);
    expect(printed()).toContain("src/a.ts, src/b.ts changed, checking");
    await handle.stop();
  });

  it("makes no extra run when nothing changed during one", async () => {
    const handle = start();
    await handle.settled();
    await tick(DEBOUNCE * 5);

    expect(check).toHaveBeenCalledTimes(1);
    await handle.stop();
  });

  it("reports a check that could not run, and keeps watching", async () => {
    check.mockRejectedValueOnce(new Error("/p/.bugzerorc is not valid JSON"));
    const handle = start();
    await handle.settled();

    expect(printed()).toContain("The checks could not run: /p/.bugzerorc is not valid JSON");
    expect(printed()).toContain("Still watching");

    emit("src/a.ts");
    await tick(DEBOUNCE);
    expect(check).toHaveBeenCalledTimes(2);
    expect(printed()).toContain("All checks passed");
    await handle.stop();
  });

  it("passes on what the watcher reports as an error", async () => {
    const handle = start();
    await handle.settled();

    fail(new Error("EMFILE: too many open files"));

    expect(printed()).toContain("The watcher reported an error: EMFILE");
    await handle.stop();
  });

  it("stops: closes the watcher, drops a run that was waiting, and ignores later changes", async () => {
    const handle = start();
    await handle.settled();
    emit("src/a.ts");

    await handle.stop();
    await tick(DEBOUNCE * 3);
    emit("src/b.ts");
    await tick(DEBOUNCE * 3);

    expect(close).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("waits for a run that is going when it is stopped, and does not say it is watching after", async () => {
    let finish!: (result: CheckResult) => void;
    check.mockImplementationOnce(() => new Promise<CheckResult>((resolve) => (finish = resolve)));
    const handle = start();

    let stopped = false;
    const stopping = handle.stop().then(() => (stopped = true));
    await tick(0);
    expect(stopped).toBe(false);

    finish(passing);
    await stopping;

    expect(stopped).toBe(true);
    expect(printed()).not.toContain("Watching for changes");
  });
});

describe("watchDirectory (the real file system)", { timeout: 30_000 }, () => {
  let root: string;
  let changes: string[];
  let watcher: { close(): void } | undefined;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-watch-test-"));
    fs.mkdirSync(path.join(root, "src"));
    fs.mkdirSync(path.join(root, "node_modules"));
    fs.mkdirSync(path.join(root, "dist"));
    changes = [];
  });

  afterEach(() => {
    watcher?.close();
    watcher = undefined;
    fs.rmSync(root, { recursive: true, force: true });
  });

  /**
   * Starts watching and gives the operating system a moment to be ready: on macOS a change made in the first instant
   * after a watch starts can be missed, which is how it behaves for anything, not a fault of the watching here.
   */
  const begin = async () => {
    watcher = watchDirectory(root, (relative) => changes.push(String(relative).replace(/\\/g, "/")), () => {});
    await new Promise((resolve) => setTimeout(resolve, 500));
  };
  /** Waits (really) until something has been heard, or a few seconds pass. */
  async function heard(match: (relative: string) => boolean, seconds = 8) {
    for (let waited = 0; waited < seconds * 1000; waited += 50) {
      if (changes.some(match)) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return false;
  }

  it("hears a change to a file in a folder of the project", async () => {
    await begin();

    fs.writeFileSync(path.join(root, "src", "a.ts"), "export {};");

    expect(await heard((relative) => relative === "src/a.ts")).toBe(true);
  });

  it("hears a change to a file in the root", async () => {
    await begin();

    fs.writeFileSync(path.join(root, "package.json"), "{}");

    expect(await heard((relative) => relative === "package.json")).toBe(true);
  });

  it("hears a file in a folder made after it started", async () => {
    await begin();
    fs.mkdirSync(path.join(root, "src", "later"));
    expect(await heard((relative) => relative === "src/later")).toBe(true);
    // The new folder has to be watched before a file in it is heard; give it a moment, then write.
    await new Promise((resolve) => setTimeout(resolve, 300));

    fs.writeFileSync(path.join(root, "src", "later", "b.ts"), "export {};");

    expect(await heard((relative) => relative === "src/later/b.ts")).toBe(true);
  });

  it("does not hear node_modules, build output or the report", async () => {
    await begin();

    fs.writeFileSync(path.join(root, "node_modules", "x.js"), "x");
    fs.writeFileSync(path.join(root, "dist", "out.js"), "x");
    fs.writeFileSync(path.join(root, "bugzero-report.md"), "x");
    fs.writeFileSync(path.join(root, "src", "marker.ts"), "x");

    expect(await heard((relative) => relative === "src/marker.ts")).toBe(true);
    expect(changes.filter((relative) => /node_modules|dist|bugzero-report/.test(relative))).toEqual([]);
  });

  it("stops hearing once closed", async () => {
    await begin();
    watcher?.close();
    // On macOS the folders made for this test can be reported late, just before the watch is closed.
    changes.length = 0;

    fs.writeFileSync(path.join(root, "src", "a.ts"), "export {};");

    expect(await heard((relative) => relative === "src/a.ts", 1)).toBe(false);
  });

  it("fails at once for a folder that cannot be watched", () => {
    expect(() => watchDirectory(path.join(root, "missing"), () => {}, () => {})).toThrow();
  });
});
