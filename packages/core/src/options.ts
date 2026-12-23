import type { StepCommands, StepName } from "@bugzero/analyzers";

export const DEFAULT_MAX_ATTEMPTS = 3;

/**
 * Validates the per-command timeout and converts it to milliseconds.
 * `undefined` means no timeout. Anything that isn't a positive, finite number
 * is rejected rather than silently becoming "no timeout" or "instant timeout".
 */
export function resolveTimeoutMs(seconds: number | undefined): number | undefined {
  if (seconds === undefined) return undefined;
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`--timeout must be a positive number of seconds (received ${seconds}).`);
  }
  return Math.round(seconds * 1000);
}

/**
 * Validates the requested number of fix attempts. Without this, a value like
 * "abc" becomes NaN, which never satisfies the loop's stop condition and keeps
 * paying for AI calls.
 */
export function resolveMaxAttempts(value: number | undefined): number {
  const attempts = value ?? DEFAULT_MAX_ATTEMPTS;
  if (!Number.isInteger(attempts) || attempts < 1) {
    throw new Error(`--max-attempts must be a whole number of 1 or more (received ${value}).`);
  }
  return attempts;
}

/**
 * Whether `hunt` asks an AI model to diagnose failures: the `--ai-report`/`--no-ai-report` flag if given, else
 * `aiReport` from `.bugzerorc`, else no. It is off unless asked for, because asking sends the error output.
 */
export function resolveAiReport(flag: boolean | undefined, configured: unknown): boolean {
  if (flag !== undefined) return flag;
  if (configured === undefined) return false;
  if (typeof configured !== "boolean") {
    throw new Error(`aiReport in .bugzerorc must be true or false (received ${JSON.stringify(configured)}).`);
  }
  return configured;
}

/**
 * Whether `rescue` may re-run only the failing test files while it is still failing them. On unless turned off
 * with `--no-focus-tests` or `"focusTests": false` in `.bugzerorc`; the flag wins. Anything in `.bugzerorc` that
 * is not true or false is rejected, naming the file, rather than being ignored.
 */
export function resolveFocusTests(flag: boolean | undefined, configured: unknown): boolean {
  if (flag !== undefined) return flag;
  if (configured === undefined) return true;
  if (typeof configured !== "boolean") {
    throw new Error(`focusTests in .bugzerorc must be true or false (received ${JSON.stringify(configured)}).`);
  }
  return configured;
}

/**
 * The token budget for a run: the `--max-tokens` flag if given, else `maxTokens` from `.bugzerorc`, else no
 * limit. 0 also means no limit, so the flag can lift one set in the file. A value that is not a whole number of 0
 * or more is rejected, naming where it came from.
 */
export function resolveMaxTokens(flag: number | undefined, configured: unknown): number | undefined {
  const source = flag !== undefined ? "--max-tokens" : "maxTokens in .bugzerorc";
  const value = flag !== undefined ? flag : configured;
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`${source} must be a whole number of 0 or more, where 0 means no limit (received ${JSON.stringify(value) ?? String(value)}).`);
  }
  return value === 0 ? undefined : value;
}

/** How many attempts in a row may make no progress before a run stops early, unless set otherwise. */
export const DEFAULT_PATIENCE = 2;

/**
 * Works out the patience for a run: the `--patience` flag if given, else `patience` from `.bugzerorc`, else the
 * default. 0 means never stop early. A value that is not a whole number of 0 or more is rejected, naming where it
 * came from, rather than being ignored.
 */
export function resolvePatience(flag: number | undefined, configured: unknown): number {
  const source = flag !== undefined ? "--patience" : "patience in .bugzerorc";
  const value = flag !== undefined ? flag : configured;
  if (value === undefined) return DEFAULT_PATIENCE;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`${source} must be a whole number of 0 or more, where 0 turns it off (received ${JSON.stringify(value) ?? String(value)}).`);
  }
  return value;
}

/**
 * Whether the model may ask to read and search the project: `--tools` or `--no-tools` if given, else `tools` from
 * `.bugzerorc`, else no, because it sends more of the project. Anything in `.bugzerorc` that is not true or false
 * is rejected, naming the file, rather than being ignored.
 */
export function resolveTools(flag: boolean | undefined, configured: unknown): boolean {
  if (flag !== undefined) return flag;
  if (configured === undefined) return false;
  if (typeof configured !== "boolean") {
    throw new Error(`tools in .bugzerorc must be true or false (received ${JSON.stringify(configured)}).`);
  }
  return configured;
}

/** With tools on, how many requests the model may make in each attempt, unless set otherwise. */
export const DEFAULT_MAX_TOOL_REQUESTS = 3;
/** A higher limit is far more likely to be a slip than a plan, and every request costs tokens. */
const HIGHEST_MAX_TOOL_REQUESTS = 20;

/**
 * The most tool requests per attempt: the `--max-tool-requests` flag if given, else `maxToolRequests` from
 * `.bugzerorc`, else the default. A value outside 1 to 20 is rejected, naming where it came from.
 */
export function resolveMaxToolRequests(flag: number | undefined, configured: unknown): number {
  const source = flag !== undefined ? "--max-tool-requests" : "maxToolRequests in .bugzerorc";
  const value = flag !== undefined ? flag : configured;
  if (value === undefined) return DEFAULT_MAX_TOOL_REQUESTS;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > HIGHEST_MAX_TOOL_REQUESTS) {
    throw new Error(`${source} must be a whole number from 1 to ${HIGHEST_MAX_TOOL_REQUESTS} (received ${JSON.stringify(value) ?? String(value)}).`);
  }
  return value;
}

/**
 * The cheaper model that picks which files the main model is shown: the `--triage-model` flag if given, else
 * `triageModel` from `.bugzerorc`, else none (no triage). Anything that is not a model name is rejected, naming
 * where it came from, rather than being ignored.
 */
export function resolveTriageModel(flag: string | undefined, configured: unknown): string | undefined {
  const value = flag !== undefined ? flag : configured;
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() === "") {
    const source = flag !== undefined ? "--triage-model" : "triageModel in .bugzerorc";
    throw new Error(`${source} must be a model name such as "gemini-2.5-flash" (received ${JSON.stringify(value) ?? String(value)}).`);
  }
  return value.trim();
}

const STEP_NAMES: readonly string[] = ["build", "lint", "test"];

/**
 * The project's own commands from `commands` in `.bugzerorc`: for any of build, lint and test, a command to run
 * or false to skip the step. Steps not listed run their package.json script. Anything else is rejected, so a
 * mistyped step or value cannot silently leave the usual script running.
 */
export function resolveCommands(configured: unknown): StepCommands {
  if (configured === undefined) return {};
  if (typeof configured !== "object" || configured === null || Array.isArray(configured)) {
    throw new Error(
      'commands in .bugzerorc must be an object such as {"build": "tsc -p .", "lint": false}, with any of build, lint and test.'
    );
  }

  const commands: StepCommands = {};
  for (const [step, command] of Object.entries(configured)) {
    if (!STEP_NAMES.includes(step)) {
      throw new Error(`commands in .bugzerorc: "${step}" is not a step. Use build, lint or test.`);
    }
    if (command !== false && (typeof command !== "string" || command.trim() === "")) {
      throw new Error(
        `commands.${step} in .bugzerorc must be a command to run, or false to skip the step (received ${JSON.stringify(command)}).`
      );
    }
    commands[step as StepName] = command;
  }
  return commands;
}
