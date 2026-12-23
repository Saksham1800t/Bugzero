import fs from "fs";
import path from "path";

export interface BugZeroConfig {
  model?: string;
  /** Set to true to have an AI model diagnose failures in the `hunt` report (not set means no model is contacted). */
  aiReport?: boolean;
  /** Extra file patterns BugZero must never edit (added to the built-in protected list). */
  protect?: string[];
  /** Built-in protected patterns that this project permits BugZero to edit. */
  allow?: string[];
  /** How many attempts in a row may make no progress before `rescue` stops early (0 turns it off). */
  patience?: number;
  /** Set to false to stop `rescue` re-running only the failing test files between attempts. */
  focusTests?: boolean;
  /** The most AI tokens a `rescue` run may use, including its report (0 or not set means no limit). */
  maxTokens?: number;
  /** Set to true to let the model ask to read and search the project during `rescue`. */
  tools?: boolean;
  /** With `tools`, the most such requests in each fix attempt (1 to 20, default 3). */
  maxToolRequests?: number;
  /** A cheaper model that picks which files the main model is shown during `rescue` (not set means every file is shown). */
  triageModel?: string;
  /** The project's own build, lint and test commands; false skips a step. Unlisted steps run package.json scripts. */
  commands?: { build?: string | false; lint?: string | false; test?: string | false };
}

const CONFIG_FILENAME = ".bugzerorc";

/** The file is there but cannot be used. The message says what is wrong and what to do about it. */
function configError(configPath: string, problem: string): Error {
  return new Error(`${configPath} ${problem} Fix it, or delete the file to use the default settings.`);
}

/** The text of the settings file, or undefined when there is none. */
function readConfigText(configPath: string): string | undefined {
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(configPath);
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw configError(configPath, `could not be read (${message}).`);
  }

  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  if (utf16) throw configError(configPath, "is saved as UTF-16, which BugZero cannot read. Save it as UTF-8.");

  const text = bytes.toString("utf-8");
  // Some Windows editors begin a UTF-8 file with a byte order mark, which JSON does not allow.
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** The settings read here must have the right type; the others are checked where they are used. */
function checkTypes(configPath: string, config: Record<string, unknown>): void {
  for (const key of ["protect", "allow"]) {
    const value = config[key];
    if (value !== undefined && !(Array.isArray(value) && value.every((entry) => typeof entry === "string"))) {
      throw configError(configPath, `has a "${key}" that is not a list of text, such as ["config/prod.json"].`);
    }
  }
  if (config.model !== undefined && typeof config.model !== "string") {
    throw configError(configPath, 'has a "model" that is not text.');
  }
}

/**
 * The project's settings from `.bugzerorc`, or none when there is no such file or it is empty. A file that
 * cannot be used is an error: ignoring it would silently drop the user's protected files and commands.
 */
export function getLocalConfig(cwd = process.cwd()): BugZeroConfig {
  const configPath = path.resolve(cwd, CONFIG_FILENAME);
  const text = readConfigText(configPath);
  if (text === undefined || text.trim() === "") return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw configError(configPath, `is not valid JSON (${(error as Error).message}).`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw configError(configPath, 'must hold a JSON object, such as {"model": "..."}.');
  }
  checkTypes(configPath, parsed as Record<string, unknown>);
  return parsed as BugZeroConfig;
}

/** Saves `config`, keeping any other settings already in the file (such as `protect` and `allow`). */
export function saveLocalConfig(config: BugZeroConfig, cwd = process.cwd()): void {
  const configPath = path.resolve(cwd, CONFIG_FILENAME);
  const merged = { ...getLocalConfig(cwd), ...config };
  fs.writeFileSync(configPath, JSON.stringify(merged, null, 2), "utf-8");
}

/** The entries of a list that say something; blank ones are left out. */
function entries(list: string[] | undefined): string[] {
  return (list ?? []).filter((entry) => entry.trim() !== "");
}

/** The project's `protect` and `allow` lists. */
export function getProtectionSettings(cwd = process.cwd()): { protect: string[]; allow: string[] } {
  const config = getLocalConfig(cwd);
  return { protect: entries(config.protect), allow: entries(config.allow) };
}

export function getSelectedModel(cwd = process.cwd()): string {
  const config = getLocalConfig(cwd);
  return config.model || "deepseek/deepseek-chat";
}
