import fs from "fs";
import path from "path";
import { REPORT_FILENAME } from "@bugzero/core";
import { stepLabel, type StepResultLike } from "./summary";

/** The result of one check (build, lint or tests), as `hunt` gets it. */
export interface CheckStep extends StepResultLike {
  output: string;
}

export interface CheckResult {
  build: CheckStep;
  lint: CheckStep;
  test: CheckStep;
}

export interface Watcher {
  close(): void;
}

/** Starts watching a folder. `onChange` gets the path that changed, relative to it, or null when that is not known. */
export type StartWatcher = (dir: string, onChange: (relativePath: string | null) => void, onError: (error: Error) => void) => Watcher;

/** Folders whose contents the project's own commands write, or that are not the project's code. */
const IGNORED_FOLDERS = new Set(["node_modules", "dist", "build", "out", "coverage", "target", "__pycache__", "venv"]);

/** Files an editor or BugZero leaves behind while it works. A change to one is not a change to the project. */
const IGNORED_FILE = /(?:~|\.swp|\.swx|\.tmp|\.bugzero\.bak|\.opspilot\.bak)$|^\.DS_Store$|^\.#|^#.*#$/;

/** Whether a folder, by its name, is left out of watching. Hidden folders (.git, .next, .turbo, .vscode) are. */
export function isIgnoredFolder(name: string): boolean {
  return IGNORED_FOLDERS.has(name) || name.startsWith(".");
}

/**
 * Whether a change to this path (relative to the project, with either kind of separator) is left out of watching:
 * anything inside an ignored folder, the report BugZero writes, and editors' scratch files. Without this, a build that
 * writes to dist/ or a report that is rewritten would set off the next run, and so on for ever.
 */
export function isIgnoredPath(relativePath: string): boolean {
  const parts = relativePath.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return false;
  const file = parts[parts.length - 1];
  if (parts.slice(0, -1).some(isIgnoredFolder)) return true;
  // The last part may be a folder (a change to dist itself) or a file (a change to .env, which is a change).
  if (IGNORED_FOLDERS.has(file) || [".git", ".next", ".turbo", ".cache", ".idea", ".vscode"].includes(file)) return true;
  return file === REPORT_FILENAME || IGNORED_FILE.test(file);
}

/** A short way to say what changed: the file, a few files, or how many. */
export function describeChange(paths: readonly string[]): string {
  if (paths.length === 0) return "starting";
  const unique = [...new Set(paths.map((entry) => entry.replace(/\\/g, "/")))];
  if (unique.length <= 3) return `${unique.join(", ")} changed`;
  return `${unique.length} files changed`;
}

/** At most this many lines of a failing step's output are shown after each run. */
export const MAX_OUTPUT_LINES = 25;

/** The lines to print after a run: each step's result, and what the first one that failed said. */
export function describeCheck(result: CheckResult, durationMs: number): string[] {
  const steps = [
    ["Build", result.build],
    ["Lint ", result.lint],
    ["Tests", result.test],
  ] as const;
  const lines = steps.map(([name, step]) => `   ${name}: ${stepLabel(step, "❌ Failed")}`);

  const failed = steps.find(([, step]) => !step.success);
  if (failed) {
    const output = failed[1].output.trim().split(/\r?\n/);
    lines.push("", `   ${failed[0].trim()} output:`);
    for (const line of output.slice(0, MAX_OUTPUT_LINES)) lines.push(`   | ${line}`);
    if (output.length > MAX_OUTPUT_LINES) {
      lines.push(`   | … ${output.length - MAX_OUTPUT_LINES} more lines. Run 'bugzero hunt' for the full report.`);
    }
  }
  const allPassed = steps.every(([, step]) => step.success);
  lines.push("", `   ${allPassed ? "✅ All checks passed" : "❌ Issues found — run 'bugzero rescue' to repair"} (${(durationMs / 1000).toFixed(1)}s)`);
  return lines;
}

export interface WatchOptions {
  /** The folder to watch */
  cwd: string;
  /** How long after the last change to wait before checking, in milliseconds */
  debounceMs: number;
  /** Runs the checks. Rejecting is reported and does not stop watching. */
  check: () => Promise<CheckResult>;
  startWatcher: StartWatcher;
  log: (line: string) => void;
  /** The time, in milliseconds (default: Date.now) */
  now?: () => number;
}

export interface WatchHandle {
  /** Stops watching, and waits for a check that is running to finish */
  stop(): Promise<void>;
  /** Resolves when nothing is running and no run is waiting for the debounce */
  settled(): Promise<void>;
}

/**
 * Checks the project once, and then again after each change to it, waiting for `debounceMs` of quiet first so a
 * burst of saves is one run. A change during a run is not lost: one more run follows it. Nothing is sent anywhere.
 */
export function watchProject(options: WatchOptions): WatchHandle {
  const { check, log, debounceMs } = options;
  const now = options.now ?? Date.now;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let changed: string[] = [];
  let stopped = false;

  const run = (): Promise<void> => {
    const reason = describeChange(changed);
    changed = [];
    log(`\n── ${new Date(now()).toLocaleTimeString()}  ${reason}, checking… ──`);
    const started = now();
    const current = check()
      .then((result) => {
        for (const line of describeCheck(result, now() - started)) log(line);
      })
      .catch((error: unknown) => {
        log(`   ❌ The checks could not run: ${error instanceof Error ? error.message : String(error)}`);
        log("   Still watching: fix that and save again.");
      })
      .then(() => {
        running = undefined;
        if (!stopped) {
          log("\n   Watching for changes (Ctrl+C to stop)…");
          if (changed.length > 0) schedule();
        }
      });
    running = current;
    return current;
  };

  const schedule = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (!stopped && running === undefined) void run();
    }, debounceMs);
  };

  const watcher = options.startWatcher(
    options.cwd,
    (relativePath) => {
      if (stopped) return;
      if (relativePath !== null && isIgnoredPath(relativePath)) return;
      changed.push(relativePath ?? "a file");
      // While a run is going, the change waits for it; its end starts the debounce.
      if (running === undefined) schedule();
    },
    (error) => log(`   ⚠️  The watcher reported an error: ${error.message}`)
  );

  void run();

  return {
    async stop() {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      watcher.close();
      await running;
    },
    async settled() {
      // A run can end and leave another waiting for its debounce, so look again until neither is left.
      while (running !== undefined || timer !== undefined) {
        if (running !== undefined) await running;
        else await new Promise((resolve) => setTimeout(resolve, debounceMs + 1));
      }
    },
  };
}

/**
 * Watches a folder and everything under it with the operating system's own file watching, one watcher per folder.
 * Folders that are left out (node_modules, build output, hidden folders) are not watched at all, which is why this
 * does not use the one recursive watcher: on Linux that one watches node_modules too, and runs out of watches.
 */
export const watchDirectory: StartWatcher = (root, onChange, onError) => {
  const watchers = new Map<string, fs.FSWatcher>();

  const watchFolder = (dir: string): void => {
    if (watchers.has(dir)) return;
    let watcher: fs.FSWatcher;
    try {
      watcher = fs.watch(dir, (event, filename) => {
        const full = filename ? path.join(dir, String(filename)) : dir;
        const relative = path.relative(root, full);
        if (relative !== "" && isIgnoredPath(relative)) return;
        onChange(relative === "" ? null : relative);
        // A new folder has to be watched too.
        if (event === "rename") {
          try {
            if (fs.statSync(full).isDirectory()) watchTree(full);
          } catch {
            // it was deleted, or is not readable
          }
        }
      });
    } catch (error) {
      if (dir === root) throw error; // nothing can be watched
      return; // a folder that went away or cannot be watched
    }
    watcher.on("error", (error) => {
      watcher.close();
      watchers.delete(dir);
      onError(error);
    });
    watchers.set(dir, watcher);
  };

  const watchTree = (dir: string): void => {
    watchFolder(dir);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !isIgnoredFolder(entry.name)) watchTree(path.join(dir, entry.name));
    }
  };

  watchTree(root);
  return {
    close() {
      for (const watcher of watchers.values()) watcher.close();
      watchers.clear();
    },
  };
};
