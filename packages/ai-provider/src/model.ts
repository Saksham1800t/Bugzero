import fs from "fs";
import path from "path";
import type { InvokeOptions } from "./provider";

/** The model used when the project's .bugzerorc does not name one. It goes through OpenRouter. */
export const DEFAULT_MODEL = "deepseek/deepseek-chat";

/** Read the selected model from .bugzerorc in the target project directory */
export function resolveModel(cwd?: string): string {
  try {
    const configPath = path.resolve(cwd ?? process.cwd(), ".bugzerorc");
    if (fs.existsSync(configPath)) {
      const config = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      if (config.model) return config.model;
    }
  } catch {
    // fall through to default
  }
  return DEFAULT_MODEL;
}

/** The model for one request: the one the caller names, else the project's. */
export function modelFor(options?: Pick<InvokeOptions, "cwd" | "model">): string {
  return options?.model || resolveModel(options?.cwd);
}
