import fs from "fs";
import path from "path";
import { getLocalConfig, saveLocalConfig } from "@opspilot/config";
import { describeProject, modelAccess, suggestedModel, type ProjectSummary } from "@opspilot/core";
import { fetchLiveModelIds, modelChoices } from "./models";

export interface InitOptions {
  /** The project to set up */
  cwd: string;
  /** Ask nothing: use what was found, and the suggested model when none is set */
  yes: boolean;
  /** Puts a question to the person and gives back their answer */
  ask: (question: string) => Promise<string>;
  log: (line: string) => void;
  /** Where keys are looked for (default: the environment) */
  env?: NodeJS.ProcessEnv;
  /** The ids in OpenRouter's catalogue; replaced in tests */
  fetchModelIds?: () => Promise<string[]>;
}

export interface InitResult {
  exitCode: 0 | 1;
  /** What happened to .bugzerorc */
  outcome: "created" | "added" | "unchanged" | "cancelled";
  model?: string;
}

/** What was found in the project, one line each. */
export function projectLines(summary: ProjectSummary): string[] {
  const lines = [`   Framework:       ${summary.framework}`];
  lines.push(`   Package manager: ${summary.packageManager}${summary.kind ? ` (${summary.kind} project)` : ""}`);
  for (const plan of summary.steps) {
    const label = `${plan.step}:`.padEnd(5);
    const what = plan.command
      ? `${plan.command}${plan.source === "bugzerorc" ? "  (from .bugzerorc)" : plan.source === "default" ? "  (BugZero's default)" : ""}`
      : plan.skipped === "off"
        ? "off (turned off in .bugzerorc)"
        : "nothing to run";
    lines.push(`   ${label}           ${what}`);
  }
  return lines;
}

/** What the chosen model needs before the first run: a key, or a model pulled into Ollama. */
export function accessLines(model: string, env: NodeJS.ProcessEnv): string[] {
  const access = modelAccess(model, env);
  if (access.keyNames.length === 0) {
    return [
      `   ${model} runs on this machine through Ollama, so it needs no key.`,
      `   Start Ollama, then fetch the model once:  ollama pull ${model.slice("ollama/".length)}`,
    ];
  }
  const names = access.keyNames.join(" or ");
  return access.keySet
    ? [`   ${access.service} key: ${names} is set.`]
    : [`   ${access.service} key: not set yet. Set ${names} in your environment before running 'bugzero rescue'.`];
}

/**
 * Sets a project up for BugZero: shows what it found, picks a model, and writes `.bugzerorc`. A `.bugzerorc` that is
 * already there is never replaced; a model it already names is kept, and only a missing model is added.
 */
export async function runInit(options: InitOptions): Promise<InitResult> {
  const { cwd, yes, ask, log } = options;
  const env = options.env ?? process.env;
  const configPath = path.join(cwd, ".bugzerorc");
  // Read first: a file that cannot be used stops here, and is never written over.
  const existing = getLocalConfig(cwd);
  const existed = fs.existsSync(configPath);

  log("\n🧭 BugZero Init");
  log("──────────────────────────────────────────────");
  log(`   Path:            ${cwd}`);
  const summary = describeProject(cwd, existing.commands);
  for (const line of projectLines(summary)) log(line);
  if (summary.steps.every((plan) => !plan.command)) {
    log(`\n⚠️  BugZero found no build, lint or test to run here. Name your own in .bugzerorc ("commands", see the README).`);
  }
  log("");

  let model: string;
  let outcome: InitResult["outcome"];
  if (typeof existing.model === "string" && existing.model.trim() !== "") {
    model = existing.model;
    outcome = "unchanged";
    log(`   Model:           ${model} (already set in .bugzerorc, left as it is; change it with 'bugzero vibe')`);
  } else {
    const chosen = yes ? suggestedModel(env) : await chooseModel(options);
    if (chosen === undefined) return { exitCode: 1, outcome: "cancelled" };
    model = chosen;
    saveLocalConfig({ model }, cwd);
    outcome = existed ? "added" : "created";
    log(`${yes ? "" : "\n"}✅ ${existed ? "Added the model to" : "Created"} .bugzerorc: ${model}`);
  }
  if (outcome === "unchanged") log("   .bugzerorc was not changed.");

  log("");
  for (const line of accessLines(model, env)) log(line);
  log("\nNext steps:");
  log("   bugzero hunt --no-ai-report     check the project (nothing is sent anywhere)");
  log("   bugzero rescue --print-prompt   see exactly what would be sent to the model");
  log("   bugzero rescue                  let the model fix what fails");
  log("   Tip: keep bugzero-report.md and *.opspilot.bak out of git, for example with a line for each in .gitignore.");
  log("");
  return { exitCode: 0, outcome, model };
}

/** Asks which model to use. Gives back undefined, saying why, when the answer is not one of the choices. */
async function chooseModel(options: InitOptions): Promise<string | undefined> {
  const { ask, log } = options;
  const suggested = suggestedModel(options.env ?? process.env);

  let liveIds: string[] | undefined;
  try {
    log("🌀 Fetching active models list from OpenRouter...");
    liveIds = await (options.fetchModelIds ?? fetchLiveModelIds)();
  } catch {
    log("⚠️ Failed to fetch models list from OpenRouter. Using the built-in list.");
  }

  const choices = modelChoices(liveIds);
  const preferred = Math.max(0, choices.findIndex((choice) => choice.id === suggested));
  log("\nWhich model should fix your bugs?\n");
  choices.forEach((choice, index) => {
    const access = modelAccess(choice.id, options.env ?? process.env);
    const key = access.keyNames.length > 0 && access.service !== "OpenRouter" ? `  needs ${access.keyNames[0]}` : "";
    log(`   [${index + 1}] ${choice.name} (${choice.id})${key}${index === preferred ? "  <- suggested" : ""}`);
  });
  log(`   [${choices.length + 1}] Another model (type its name)`);
  log("");

  const answer = (await ask(`Select a number (1-${choices.length + 1}), or press Enter for ${preferred + 1}: `)).trim();
  const number = answer === "" ? preferred + 1 : Number(answer);
  if (!Number.isInteger(number) || number < 1 || number > choices.length + 1) {
    log("❌ Invalid selection. Nothing was written.");
    return undefined;
  }
  if (number <= choices.length) return choices[number - 1].id;

  const typed = (await ask("Model name (for example claude-opus-5-5, or ollama/llama3.2): ")).trim();
  if (typed === "") {
    log("❌ No model entered. Nothing was written.");
    return undefined;
  }
  return typed;
}
