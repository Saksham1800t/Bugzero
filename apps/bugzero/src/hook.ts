import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

export const HOOK_START = "# >>> bugzero pre-push >>>";
export const HOOK_END = "# <<< bugzero pre-push <<<";

/** What the hook runs with: the folder (or package) to check and a time limit, all optional. */
export interface HookArguments {
  /** The project's folder, relative to the repository's top (default: the top itself) */
  path?: string;
  /** A package of a monorepo, by name or folder */
  workspace?: string;
  /** Stop a check that runs longer than this many seconds */
  timeoutSeconds?: number;
}

/** Text safe to put in a shell script as one word. */
export function shellQuote(text: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

function huntArguments(args: HookArguments): string {
  const parts = ["--no-ai-report"];
  if (args.path !== undefined) parts.push("--path", shellQuote(args.path));
  if (args.workspace !== undefined) parts.push("--workspace", shellQuote(args.workspace));
  if (args.timeoutSeconds !== undefined) parts.push("--timeout", String(args.timeoutSeconds));
  return parts.join(" ");
}

/**
 * The part BugZero puts in a pre-push hook. It runs `hunt` with no AI model, stops the push when a check fails,
 * and lets the push go ahead, with a warning, when BugZero is not installed there. A failed `hunt` is not the same
 * as a missing one, so only a failure blocks.
 */
export function hookBlock(args: HookArguments = {}): string {
  const hunt = `hunt ${huntArguments(args)}`;
  const stop = `{ echo "bugzero: the checks failed, so the push was stopped (skip once with: git push --no-verify)" >&2; exit 1; }`;
  return [
    HOOK_START,
    "# Added by 'bugzero hook install'. Runs the project's build, lint and tests, with no AI model, and stops the push",
    "# if one fails. Remove it with 'bugzero hook uninstall'.",
    "if command -v bugzero >/dev/null 2>&1; then",
    `  bugzero ${hunt} || ${stop}`,
    "elif [ -x ./node_modules/.bin/bugzero ]; then",
    `  ./node_modules/.bin/bugzero ${hunt} || ${stop}`,
    "else",
    `  echo "bugzero: not installed here, so the pre-push check was skipped (install it with: npm install -g bugzero)" >&2`,
    "fi",
    HOOK_END,
  ].join("\n");
}

const BLOCK = new RegExp(`\\n?${escape(HOOK_START)}[\\s\\S]*?${escape(HOOK_END)}\\n?`);

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whether the first line says the file is run by a shell. A file with no such line is run by one too. */
function isShellScript(text: string): boolean {
  const first = text.split(/\r?\n/, 1)[0];
  if (!first.startsWith("#!")) return true;
  return /^#!\s*(?:\/usr\/bin\/env\s+(?:-S\s+)?)?(?:\S*\/)?(?:ba|z|da|k|a)?sh\b/.test(first);
}

export type InstallAction = "created" | "added" | "updated" | "unchanged";

export type InstallPlan = { ok: true; action: InstallAction; content: string } | { ok: false; reason: string };

/** What the hook file should become, given what it holds now (undefined when there is none). Changes nothing. */
export function planInstall(existing: string | undefined, block: string): InstallPlan {
  if (existing === undefined) return { ok: true, action: "created", content: `#!/bin/sh\n\n${block}\n` };

  if (BLOCK.test(existing)) {
    const content = existing.replace(BLOCK, (match) => `${match.startsWith("\n") ? "\n" : ""}${block}${match.endsWith("\n") ? "\n" : ""}`);
    return { ok: true, action: content === existing ? "unchanged" : "updated", content };
  }
  if (!isShellScript(existing)) {
    return {
      ok: false,
      reason: `The pre-push hook there is not a shell script (it starts with ${JSON.stringify(existing.split(/\r?\n/, 1)[0])}), so BugZero will not add to it.`,
    };
  }
  if (/^exit\b/m.test(existing)) {
    return {
      ok: false,
      reason: "The pre-push hook there has an `exit` line, so anything added at its end might never run.",
    };
  }
  const separator = existing.endsWith("\n") ? "\n" : "\n\n";
  return { ok: true, action: "added", content: `${existing}${separator}${block}\n` };
}

export type UninstallPlan = { removed: false } | { removed: true; content: string | undefined };

/** What the hook file should become once BugZero's part is gone. `content` is undefined when nothing else is left. */
export function planUninstall(existing: string): UninstallPlan {
  if (!BLOCK.test(existing)) return { removed: false };
  const rest = existing.replace(BLOCK, "\n").replace(/\n{3,}/g, "\n\n");
  const meaningful = rest.split(/\r?\n/).some((line) => line.trim() !== "" && !line.startsWith("#!"));
  return { removed: true, content: meaningful ? `${rest.replace(/\s+$/, "")}\n` : undefined };
}

function git(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("git was not found. Install git to use hooks.", { cause: error });
    const stderr = String((error as { stderr?: unknown }).stderr ?? "").trim();
    throw new Error(`${cwd} is not inside a git repository${stderr.includes("not a git repository") ? "" : ` (${stderr})`}. Run 'git init' first.`, { cause: error });
  }
}

/** Where git keeps this repository's hooks (it follows `core.hooksPath` and worktrees). Throws when `cwd` is not in a repository. */
export function hooksDirectory(cwd: string): string {
  return path.resolve(cwd, git(cwd, ["rev-parse", "--git-path", "hooks"]));
}

/** The folder git runs hooks from: the top of the working tree. Throws when `cwd` is not in a repository. */
export function repositoryTop(cwd: string): string {
  return fs.realpathSync.native(path.resolve(git(cwd, ["rev-parse", "--show-toplevel"])));
}

/** `dir` as the hook should name it: relative to the repository's top, with / separators, or undefined for the top itself. */
export function pathFromTop(top: string, dir: string): string | undefined {
  const relative = path.relative(fs.realpathSync.native(top), fs.realpathSync.native(dir)).replace(/\\/g, "/");
  return relative === "" ? undefined : relative;
}

const HOOK_NAME = "pre-push";

export interface InstallResult {
  file: string;
  action: InstallAction;
  /** The copy of the hook as it was, made before BugZero's part was added to a hook of the person's own */
  backup?: string;
}

/** Puts BugZero's part into the repository's pre-push hook. Throws, changing nothing, when it cannot be done safely. */
export function installHook(cwd: string, args: HookArguments = {}): InstallResult {
  const dir = hooksDirectory(cwd);
  const file = path.join(dir, HOOK_NAME);
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined;

  const plan = planInstall(existing, hookBlock(args));
  if (!plan.ok) {
    throw new Error(
      `${plan.reason} Add this to ${file} yourself, before any \`exit\`:\n\n${hookBlock(args)}\n`
    );
  }
  if (plan.action === "unchanged") return { file, action: "unchanged" };

  fs.mkdirSync(dir, { recursive: true });
  let backup: string | undefined;
  if (plan.action === "added") {
    // Never overwrite an earlier copy: it may be the only one of the person's original. One from an earlier
    // version is called `pre-push.opspilot.bak`; it is kept, and no second copy is made next to it.
    const earlier = `${file}.opspilot.bak`;
    backup = fs.existsSync(earlier) ? earlier : `${file}.bugzero.bak`;
    if (!fs.existsSync(backup)) fs.writeFileSync(backup, existing as string);
  }
  fs.writeFileSync(file, plan.content);
  try {
    fs.chmodSync(file, 0o755);
  } catch {
    // not supported on this file system
  }
  return { file, action: plan.action, backup };
}

export type UninstallAction = "removed" | "deleted" | "not-installed";

/** Takes BugZero's part out of the pre-push hook, and the file too when nothing else was in it. */
export function uninstallHook(cwd: string): { file: string; action: UninstallAction } {
  const file = path.join(hooksDirectory(cwd), HOOK_NAME);
  if (!fs.existsSync(file)) return { file, action: "not-installed" };

  const plan = planUninstall(fs.readFileSync(file, "utf8"));
  if (!plan.removed) return { file, action: "not-installed" };
  if (plan.content === undefined) {
    fs.rmSync(file);
    return { file, action: "deleted" };
  }
  fs.writeFileSync(file, plan.content);
  return { file, action: "removed" };
}
