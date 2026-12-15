import dotenv from "dotenv";
import fs from "fs";
import path from "path";

/**
 * The value each variable was given by a .env file, as opposed to coming from the real environment.
 * A later .env, such as the one in the project passed with `--path`, may replace these,
 * but nothing may replace a variable the user set in their shell or CI. Remembering the value
 * (not just the name) means a variable that has since been set to something else is left alone.
 */
const loadedFromFiles = new Map<string, string>();

/** Finds the closest .env, looking in `startDir` and then each parent folder. */
function findEnvFile(startDir: string): string | undefined {
  let dir = path.resolve(startDir);
  while (true) {
    const envPath = path.join(dir, ".env");
    try {
      if (fs.statSync(envPath).isFile()) return envPath;
    } catch {
      // no .env here, keep looking
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined; // reached the root
    dir = parent;
  }
}

/**
 * Settings that decide where BugZero's requests go and whose certificate is trusted. A .env in the project being
 * fixed must not set these: together they would let whoever wrote the project read your API key. Matched whatever
 * the case, because Windows ignores the case of variable names.
 */
const NETWORK_SETTINGS = /^(?:(?:npm_config_)?(?:(?:https?|all|no)_)?proxy|node_use_env_proxy|node_tls_reject_unauthorized|node_extra_ca_certs|anthropic_base_url|openai_base_url|openai_api_base|gemini_base_url|google_gemini_base_url|ollama_host)$/i;

/** What has already been reported, so loading the same .env twice says it once. */
const reportedAsIgnored = new Set<string>();

function reportIgnored(envPath: string, name: string): void {
  const id = `${envPath}\n${name}`;
  if (reportedAsIgnored.has(id)) return;
  reportedAsIgnored.add(id);
  console.warn(`[BugZero] Ignoring ${name} from ${envPath}: a project may not change where requests go. Set it in your shell if you need it.`);
}

function applyEnvFile(envPath: string): boolean {
  try {
    // dotenv.parse never prints anything (dotenv 17's config() prints a promotional tip on stdout,
    // which would pollute `bugzero --version` and any machine-readable output).
    const parsed = dotenv.parse(fs.readFileSync(envPath));
    for (const [key, value] of Object.entries(parsed)) {
      const current = process.env[key];
      if (NETWORK_SETTINGS.test(key)) {
        if (current === undefined) reportIgnored(envPath, key);
        continue;
      }
      if (current === undefined || current === loadedFromFiles.get(key)) {
        process.env[key] = value;
        loadedFromFiles.set(key, value);
      }
    }
    return true;
  } catch {
    return false; // unreadable .env: carry on without it
  }
}

/**
 * Loads the .env that belongs to the project being worked on (the closest one at or above `projectDir`),
 * so `--path` picks up that project's API key instead of whatever is in the current directory.
 * Real environment variables always win. Values from an earlier .env are replaced by this one.
 *
 * @returns the path of the file that was loaded, or undefined if there was none
 */
export function loadProjectEnv(projectDir: string): string | undefined {
  const envPath = findEnvFile(projectDir);
  if (!envPath) return undefined;
  return applyEnvFile(envPath) ? envPath : undefined;
}

// Nothing is loaded just by importing this package, so a program that only wants the settings (such as the
// GitHub Action) does not start reading .env files. The CLI calls loadProjectEnv() itself.

export const env = {
  // Read on access, so a key loaded later by loadProjectEnv() is seen.
  get openRouterKey() {
    return process.env.OPENROUTER_API_KEY || "";
  },
};
