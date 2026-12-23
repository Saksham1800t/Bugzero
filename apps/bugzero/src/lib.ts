import { loadProjectEnv } from "@bugzero/config";
import {
  detectFramework,
  orchestrate,
  orchestrateAndFix,
  projectPackageManager,
  REPORT_FILENAME,
  resolveMaxAttempts,
  resolveMaxTokens,
  resolveMaxToolRequests,
  resolvePatience,
  resolveTimeoutMs,
  resolveTriageModel,
  resolveWorkspaceTarget,
} from "@bugzero/core";
import path from "path";
import { buildHuntJson, buildRescueJson, JSON_SCHEMA_VERSION, type HuntJson, type RescueJson } from "./json-output";
import { withQuietConsole } from "./quiet";

/**
 * BugZero as a library: `import { hunt, rescue } from "bugzero"`. Both resolve to the same document `--json` prints,
 * so the format, its versioning and its JSON Schemas (docs/json-schema/) are the same. Starting the CLI is a separate
 * file; importing this one never reads the command line or exits the process.
 */
export { JSON_SCHEMA_VERSION };
export type { RescueOutcome, StepJson, StepStatus } from "./json-output";

interface CommonOptions {
  /** The project's folder (default: the current folder). With `workspace`, the monorepo's root. */
  path?: string;
  /** In a monorepo: work on one package, by its name or folder. */
  workspace?: string;
  /** Stop any build, lint or test command that runs longer than this many seconds. */
  timeoutSeconds?: number;
  /**
   * Receives the progress lines BugZero would print, one line each. Without it they are dropped: the library prints
   * nothing. Only one call can run at a time in a process; a second one while the first runs fails at once.
   */
  log?: (line: string) => void;
}

export interface HuntOptions extends CommonOptions {
  /** Set to true to have an AI model diagnose failures in the report (default: `.bugzerorc`, else false). */
  aiReport?: boolean;
}

export interface RescueOptions extends CommonOptions {
  /** The most repair attempts (default 3). */
  maxAttempts?: number;
  /** Stop early after this many attempts in a row make no progress (default 2, 0 turns it off). */
  patience?: number;
  /** Limit the AI tokens the run may use, the report included (0 for no limit). */
  maxTokens?: number;
  /** Set to false to always run the full build, lint and tests between attempts. */
  focusTests?: boolean;
  /** Let the model ask to read and search project files before proposing a fix (sends more of your code). */
  tools?: boolean;
  /** With tools, the most such requests per attempt, 1 to 20. */
  maxToolRequests?: number;
  /** A cheaper model that picks which files the main model is shown. It is sent the errors and file names. */
  triageModel?: string;
  /** Analyse only: nothing is written. */
  dryRun?: boolean;
  /** Build the prompt that would be sent to the model and return it as `prompt`, sending and writing nothing. */
  printPrompt?: boolean;
}

/** What `hunt()` resolves to: the document `bugzero hunt --json` prints (docs/json-schema/hunt.schema.json). */
export type HuntResult = HuntJson;

/** What `rescue()` resolves to: the document `bugzero rescue --json` prints (docs/json-schema/rescue.schema.json). */
export type RescueResult = RescueJson;

/** What a call needs to know about the project, found the way the CLI finds it. */
function target(options: CommonOptions) {
  const root = path.resolve(options.path ?? ".");
  const workspace = options.workspace === undefined ? undefined : resolveWorkspaceTarget(root, options.workspace);
  const cwd = workspace?.cwd ?? root;
  if (options.timeoutSeconds !== undefined) resolveTimeoutMs(options.timeoutSeconds); // throws on a bad value
  loadProjectEnv(cwd);
  return {
    cwd,
    settingsDir: workspace?.settingsDir,
    info: {
      path: cwd,
      framework: detectFramework(cwd),
      packageManager: projectPackageManager(cwd),
      reportPath: path.resolve(cwd, REPORT_FILENAME),
    },
  };
}

/**
 * Runs the project's build, lint and tests and reports each one. Changes no files except the report, and contacts no
 * model unless `aiReport: true` (or the project's `.bugzerorc` asks for it). Rejects, with an Error saying why, when it cannot run at all.
 */
export function hunt(options: HuntOptions = {}): Promise<HuntResult> {
  return withQuietConsole(options.log, async () => {
    const { cwd, settingsDir, info } = target(options);
    const { build, lint, test } = await orchestrate({ cwd, settingsDir, timeoutSeconds: options.timeoutSeconds, aiReport: options.aiReport });
    return buildHuntJson(info, { build, lint, test });
  });
}

/**
 * Runs the checks and, when one fails, asks an AI model for a fix and applies it, until they pass or the attempts run
 * out. Needs an API key in the environment or the project's .env, as the CLI does. Rejects, with an Error saying why,
 * when it cannot run at all; a repair that did not work is a result with `success: false`, not a rejection.
 */
export function rescue(options: RescueOptions = {}): Promise<RescueResult> {
  return withQuietConsole(options.log, async () => {
    const { cwd, settingsDir, info } = target(options);
    const maxAttempts = resolveMaxAttempts(options.maxAttempts ?? 3);
    // A bad value fails here, before anything runs.
    resolvePatience(options.patience, undefined);
    resolveMaxTokens(options.maxTokens, undefined);
    resolveMaxToolRequests(options.maxToolRequests, undefined);
    resolveTriageModel(options.triageModel, undefined);
    const dryRun = options.dryRun === true;

    const result = await orchestrateAndFix({
      cwd,
      settingsDir,
      maxAttempts,
      dryRun,
      timeoutSeconds: options.timeoutSeconds,
      printPrompt: options.printPrompt === true,
      patience: options.patience,
      // Only an explicit false beats .bugzerorc, as with --no-focus-tests.
      focusTests: options.focusTests === false ? false : undefined,
      maxTokens: options.maxTokens,
      tools: options.tools,
      maxToolRequests: options.maxToolRequests,
      triageModel: options.triageModel,
    });
    return buildRescueJson(result, { ...info, dryRun });
  });
}
