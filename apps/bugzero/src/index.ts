#!/usr/bin/env node

import { getProtectionSettings, loadProjectEnv } from "@bugzero/config";
import { undoChanges } from "@bugzero/patcher";
import { createProtectedPathRules } from "@bugzero/shared";
import { Command } from "commander";
import fs from "fs";
import path from "path";
import { runInit } from "./init";
import { fetchLiveModelIds, modelChoices } from "./models";
import {
  orchestrate,
  orchestrateAndFix,
  detectFramework,
  projectPackageManager,
  resolveMaxAttempts,
  resolveMaxTokens,
  resolveMaxToolRequests,
  resolvePatience,
  resolveTimeoutMs,
  resolveTriageModel,
  resolveWorkspaceTarget,
  REPORT_FILENAME,
  type WorkspaceTarget,
} from "@bugzero/core";
import { buildErrorJson, buildHuntJson, buildRescueJson } from "./json-output";
import { createApprovalHandler } from "./approval";
import { buildChangeDiffLines, buildRescueSummary, buildUndoHintLines, buildUndoSummary, stepLabel, type StepResultLike } from "./summary";
import { watchDirectory, watchProject } from "./watch";
import { installHook, pathFromTop, repositoryTop, uninstallHook } from "./hook";

// The current folder's .env, so commands without --path find the API key. hunt and rescue load the
// --path project's .env as well once they know which project that is.
loadProjectEnv(process.cwd());

// dist/index.js sits one level below the package root, where package.json is always published
const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf-8"));

const TIMEOUT_DESCRIPTION = "Stop any build/lint/test command that runs longer than this many seconds";

/** Parses --timeout up front so a bad value fails before any command runs. */
function parseTimeout(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const seconds = Number(raw);
  resolveTimeoutMs(seconds); // throws on anything that isn't a positive number
  return seconds;
}

const JSON_DESCRIPTION = "Print the result as one JSON document on stdout (human-readable logs go to stderr)";

/** In --json mode stdout must hold exactly one JSON document, so every other log line goes to stderr. */
function routeLogsToStderr(): void {
  const toStderr = (...args: unknown[]) => console.error(...args);
  console.log = toStderr;
  console.info = toStderr;
  console.debug = toStderr;
}

/** Exits with `exitCode`, first writing `json` (when given) to stdout and waiting for it to flush so piped output isn't cut off. */
function finish(exitCode: number, json?: unknown): void {
  if (json === undefined) process.exit(exitCode);
  process.stdout.write(`${JSON.stringify(json, null, 2)}\n`, () => process.exit(exitCode));
}

/** The lines that say a run is on one package of a monorepo, and whose settings it uses. */
function workspaceLines(workspace: WorkspaceTarget | undefined): string[] {
  if (!workspace) return [];
  const lines = [`   Workspace:   ${workspace.name} (${workspace.relativeDir}), in the monorepo at ${workspace.root}`];
  if (workspace.settingsFrom === "root") {
    lines.push(`   Settings:    the monorepo's .bugzerorc (${workspace.relativeDir} has none)`);
  } else if (workspace.settingsFrom === "package") {
    lines.push(`   Settings:    the package's own .bugzerorc`);
  }
  return lines;
}

const program = new Command();

program
  .name("bugzero")
  .description("AI-powered build issue fixer — detects and repairs build errors automatically")
  .version(version);

// ── bugzero hunt ─────────────────────────────────────────────────────────────
program
  .command("hunt")
  .description("Run build, lint, and tests — report issues without modifying files")
  .option("-p, --path <dir>", "Path to the target project", ".")
  .option("-w, --workspace <package>", "In a monorepo: work on one package, by its name or folder (--path is the monorepo's root)")
  .option("-t, --timeout <seconds>", TIMEOUT_DESCRIPTION)
  .option("--ai-report", "Ask an AI model to diagnose failures in the report (sends the error output to it)")
  .option("--no-ai-report", "Do not contact an AI model (the default); overrides aiReport in .bugzerorc")
  .option("--json", JSON_DESCRIPTION)
  .action(async (opts) => {
    const json: boolean = opts.json === true;
    if (json) routeLogsToStderr();
    try {
      const workspace = opts.workspace === undefined ? undefined : resolveWorkspaceTarget(path.resolve(opts.path), opts.workspace);
      const cwd = workspace?.cwd ?? path.resolve(opts.path);
      loadProjectEnv(cwd);
      const timeoutSeconds = parseTimeout(opts.timeout);
      const framework = detectFramework(cwd);
      const packageManager = projectPackageManager(cwd);

      console.log(`\n🔍 BugZero — Analyzing project`);
      console.log(`   Path:      ${cwd}`);
      for (const line of workspaceLines(workspace)) console.log(line);
      console.log(`   Framework: ${framework}`);
      console.log(`   Package manager: ${packageManager}`);
      if (timeoutSeconds !== undefined) console.log(`   Timeout:   ${timeoutSeconds}s per command`);
      console.log();

      const { build, lint, test } = await orchestrate({ cwd, settingsDir: workspace?.settingsDir, timeoutSeconds, aiReport: opts.aiReport });

      console.log("── Pipeline Summary ───────────────────────────");
      const label = (r: StepResultLike) => stepLabel(r);
      console.log(`   Build: ${label(build)}`);
      console.log(`   Lint:  ${label(lint)}`);
      console.log(`   Tests: ${label(test)}`);
      console.log("───────────────────────────────────────────────");

      const allPassed = build.success && lint.success && test.success;
      console.log(`\n${allPassed ? "✅ All checks passed" : "❌ Issues found — run 'bugzero rescue' to repair"}\n`);
      finish(
        allPassed ? 0 : 1,
        json
          ? buildHuntJson(
              { path: cwd, framework, packageManager, reportPath: path.resolve(cwd, REPORT_FILENAME) },
              { build, lint, test }
            )
          : undefined
      );
    } catch (error: any) {
      console.error(`\n❌ [BugZero] Execution failed: ${error.message || error}`);
      finish(1, json ? buildErrorJson(String(error.message || error)) : undefined);
    }
  });

// ── bugzero watch ────────────────────────────────────────────────────────────
/** The `--debounce` flag: milliseconds to wait after the last change, 0 to 60000. */
function parseDebounce(value: string | undefined): number {
  if (value === undefined) return 500;
  const ms = Number(value);
  if (!Number.isInteger(ms) || ms < 0 || ms > 60_000) {
    throw new Error(`--debounce must be a whole number of milliseconds from 0 to 60000 (received ${JSON.stringify(value)}).`);
  }
  return ms;
}

program
  .command("watch")
  .description("Run build, lint and tests again each time a file changes. Sends nothing to an AI model and writes no report")
  .option("-p, --path <dir>", "Path to the target project", ".")
  .option("-w, --workspace <package>", "In a monorepo: work on one package, by its name or folder (--path is the monorepo's root)")
  .option("-t, --timeout <seconds>", TIMEOUT_DESCRIPTION)
  .option("--debounce <ms>", "How long to wait after the last change before checking, 0 to 60000 (default 500)")
  .action(async (opts) => {
    try {
      const workspace = opts.workspace === undefined ? undefined : resolveWorkspaceTarget(path.resolve(opts.path), opts.workspace);
      const cwd = workspace?.cwd ?? path.resolve(opts.path);
      loadProjectEnv(cwd);
      const timeoutSeconds = parseTimeout(opts.timeout);
      const debounceMs = parseDebounce(opts.debounce);

      console.log(`\n👀 BugZero — Watching project`);
      console.log(`   Path:      ${cwd}`);
      for (const line of workspaceLines(workspace)) console.log(line);
      console.log(`   Framework: ${detectFramework(cwd)}`);
      console.log(`   Package manager: ${projectPackageManager(cwd)}`);
      console.log(`   Debounce:  ${debounceMs}ms`);
      console.log("   Nothing is sent to an AI model, and no report is written. node_modules, build output and hidden folders are not watched.");

      const handle = watchProject({
        cwd,
        debounceMs,
        check: () => orchestrate({ cwd, settingsDir: workspace?.settingsDir, timeoutSeconds, quiet: true }),
        startWatcher: watchDirectory,
        log: (line) => console.log(line),
      });
      const stop = () => {
        void handle.stop().then(() => {
          console.log("\nStopped watching.");
          process.exit(0);
        });
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    } catch (error: any) {
      console.error(`\n❌ [BugZero] Execution failed: ${error.message || error}`);
      process.exitCode = 1;
    }
  });

// ── bugzero hook ─────────────────────────────────────────────────────────────
const hook = program.command("hook").description("Check the project before every 'git push' (a pre-push hook that runs hunt, with no AI model)");

hook
  .command("install")
  .description("Add a pre-push hook that stops the push when the build, lint or tests fail")
  .option("-p, --path <dir>", "Path to the target project", ".")
  .option("-w, --workspace <package>", "In a monorepo: check one package, by its name or folder (--path is the monorepo's root)")
  .option("-t, --timeout <seconds>", TIMEOUT_DESCRIPTION)
  .action((opts) => {
    try {
      const dir = path.resolve(opts.path);
      // Fail now, not at the first push, for a package that does not exist or a bad timeout.
      if (opts.workspace !== undefined) resolveWorkspaceTarget(dir, opts.workspace);
      const timeoutSeconds = parseTimeout(opts.timeout);
      const result = installHook(dir, {
        path: pathFromTop(repositoryTop(dir), dir),
        workspace: opts.workspace,
        timeoutSeconds,
      });

      const verb = { created: "Installed", added: "Added BugZero to", updated: "Updated BugZero in", unchanged: "BugZero was already set up in" }[result.action];
      console.log(`\n🪝 ${verb} ${result.file}`);
      if (result.backup) console.log(`   Your hook, as it was, is kept in ${result.backup}`);
      if (result.action !== "unchanged") {
        console.log("   Each 'git push' now runs build, lint and tests first (no AI model, nothing sent anywhere) and stops if one fails.");
        console.log("   A push can be made once without it: git push --no-verify");
        console.log("   If bugzero is not installed on the machine that pushes, the check is skipped with a warning.");
        console.log("   It writes bugzero-report.md in the project each time; add that file to .gitignore if you don't want it showing up.");
      }
      console.log("   Remove it with: bugzero hook uninstall\n");
    } catch (error: any) {
      console.error(`\n❌ [BugZero] ${error.message || error}`);
      process.exitCode = 1;
    }
  });

hook
  .command("uninstall")
  .description("Remove BugZero's part from the pre-push hook (anything else in it stays)")
  .option("-p, --path <dir>", "Path to the target project", ".")
  .action((opts) => {
    try {
      const result = uninstallHook(path.resolve(opts.path));
      if (result.action === "not-installed") {
        console.log(`\nBugZero is not in ${result.file}, so nothing was changed.\n`);
      } else {
        console.log(`\n🪝 ${result.action === "deleted" ? "Removed the hook" : "Took BugZero out of"} ${result.file}\n`);
      }
    } catch (error: any) {
      console.error(`\n❌ [BugZero] ${error.message || error}`);
      process.exitCode = 1;
    }
  });

// ── bugzero rescue ───────────────────────────────────────────────────────────
program
  .command("rescue")
  .description("Detect build failures and automatically apply AI-generated fixes")
  .option("-p, --path <dir>", "Path to the target project", ".")
  .option("-w, --workspace <package>", "In a monorepo: work on one package, by its name or folder (--path is the monorepo's root)")
  .option("-n, --max-attempts <number>", "Maximum AI fix attempts", "3")
  .option("-t, --timeout <seconds>", TIMEOUT_DESCRIPTION)
  .option("--patience <n>", "Stop early after this many attempts in a row make no progress (default 2, 0 turns it off)")
  .option("--max-tokens <n>", "Limit the AI tokens the run may use, the report included (default no limit, 0 for none)")
  .option("--no-focus-tests", "Always run the full build, lint and tests, instead of re-running only the failing test files between attempts")
  .option("--tools", "Let the AI model ask to read and search project files before proposing a fix (off by default; sends more of your code)")
  .option("--no-tools", "Do not offer those tools, even if .bugzerorc turns them on")
  .option("--max-tool-requests <n>", "With tools, the most such requests per attempt, 1 to 20 (default 3)")
  .option("--triage-model <model>", "Let a cheaper model pick which files the main model is shown; it is sent the errors and file names (off by default)")
  .option("--dry-run", "Analyse only — print what would be fixed without writing files", false)
  .option("--approve", "Show each proposed fix as a diff and ask before writing it (needs an interactive terminal)")
  .option("--print-prompt", "Print the exact prompt that would be sent to the AI model, then stop (nothing is sent, no files are written)")
  .option("--json", JSON_DESCRIPTION)
  .action(async (opts) => {
    const json: boolean = opts.json === true;
    const printPrompt: boolean = opts.printPrompt === true;
    // stdout must hold only the JSON document or only the prompt, so progress logs go to stderr
    if (json || printPrompt) routeLogsToStderr();
    try {
      const workspace = opts.workspace === undefined ? undefined : resolveWorkspaceTarget(path.resolve(opts.path), opts.workspace);
      const cwd = workspace?.cwd ?? path.resolve(opts.path);
      loadProjectEnv(cwd);
      const maxAttempts = resolveMaxAttempts(Number(opts.maxAttempts));
      const timeoutSeconds = parseTimeout(opts.timeout);
      const patience = opts.patience === undefined ? undefined : Number(opts.patience);
      resolvePatience(patience, undefined); // a bad --patience fails here, before anything runs
      const maxTokens = opts.maxTokens === undefined ? undefined : Number(opts.maxTokens);
      resolveMaxTokens(maxTokens, undefined); // likewise for --max-tokens
      // Commander gives true unless --no-focus-tests was passed; only an explicit false should beat .bugzerorc.
      const focusTests: boolean | undefined = opts.focusTests === false ? false : undefined;
      // Undefined unless --tools or --no-tools was passed, so that .bugzerorc decides.
      const tools: boolean | undefined = opts.tools;
      const maxToolRequests = opts.maxToolRequests === undefined ? undefined : Number(opts.maxToolRequests);
      resolveMaxToolRequests(maxToolRequests, undefined); // a bad value fails here too
      const triageModel: string | undefined = opts.triageModel;
      resolveTriageModel(triageModel, undefined); // and a blank --triage-model
      const dryRun: boolean = opts.dryRun;

      // Approval only matters when something would be written, so --dry-run and --print-prompt do not need it.
      // Without a terminal nobody can answer: stop now, before running anything or spending any tokens.
      let approve: ReturnType<typeof createApprovalHandler> | undefined;
      if (opts.approve === true && !dryRun && !printPrompt) {
        if (!process.stdin.isTTY || !process.stderr.isTTY) {
          throw new Error(
            "--approve asks you to confirm each fix, which needs an interactive terminal, and there is none here (for example in CI, or when input is piped). Run it in a terminal, or leave out --approve."
          );
        }
        approve = createApprovalHandler({ input: process.stdin, output: process.stderr });
      }
      const framework = detectFramework(cwd);
      const packageManager = projectPackageManager(cwd);

      console.log(`\n🤖 BugZero Fix`);
      console.log(`   Path:        ${cwd}`);
      for (const line of workspaceLines(workspace)) console.log(line);
      console.log(`   Framework:   ${framework}`);
      console.log(`   Package manager: ${packageManager}`);
      console.log(`   Max attempts: ${maxAttempts}`);
      if (timeoutSeconds !== undefined) console.log(`   Timeout:     ${timeoutSeconds}s per command`);
      if (patience !== undefined) console.log(`   Patience:    ${patience === 0 ? "off" : `${patience} attempt(s) without progress`}`);
      if (maxTokens !== undefined) console.log(`   Token budget: ${maxTokens === 0 ? "no limit" : maxTokens}`);
      if (triageModel !== undefined) console.log(`   Triage model: ${triageModel.trim()}`);
      if (focusTests === false) console.log(`   Focus tests: off (the full pipeline runs every time)`);
      if (dryRun) console.log(`   Mode:        DRY RUN (no files will be modified)`);
      console.log();

      const result = await orchestrateAndFix({
        cwd,
        settingsDir: workspace?.settingsDir,
        maxAttempts,
        dryRun,
        timeoutSeconds,
        printPrompt,
        approve,
        patience,
        focusTests,
        maxTokens,
        tools,
        maxToolRequests,
        triageModel,
      });

      if (result.promptPreview !== undefined) {
        // --print-prompt: show the prompt and stop. Nothing was sent to a model.
        if (json) {
          finish(
            0,
            buildRescueJson(result, {
              path: cwd,
              framework,
              packageManager,
              dryRun,
              reportPath: path.resolve(cwd, REPORT_FILENAME),
            })
          );
        } else {
          process.stdout.write(`${result.promptPreview}
`, () => process.exit(0));
        }
        return;
      }

      console.log("\n──────────────────────────────────────────────");
      const summary = buildRescueSummary(result, { dryRun });
      for (const line of summary.lines) console.log(line);
      for (const line of buildChangeDiffLines(cwd, result)) console.log(line);
      for (const line of buildUndoHintLines(cwd, result, { dryRun })) console.log(line);
      console.log();

      finish(
        summary.exitCode,
        json
          ? buildRescueJson(result, {
              path: cwd,
              framework,
              packageManager,
              dryRun,
              reportPath: path.resolve(cwd, REPORT_FILENAME),
            })
          : undefined
      );
    } catch (error: any) {
      console.error(`\n❌ [BugZero] Execution failed: ${error.message || error}`);
      finish(1, json ? buildErrorJson(String(error.message || error)) : undefined);
    }
  });

// ── bugzero undo ─────────────────────────────────────────────────────────────
program
  .command("undo")
  .description("Put back the files BugZero changed, from the backups saved next to them")
  .option("-p, --path <dir>", "Path to the target project", ".")
  .option("--dry-run", "Show what would be restored without changing anything", false)
  .option("--force", "Also restore files that were edited after BugZero fixed them (those edits are lost)", false)
  .action((opts) => {
    try {
      const cwd = path.resolve(opts.path);
      // A settings file that cannot be used must not stop someone getting their files back.
      let settings: ReturnType<typeof getProtectionSettings> | undefined;
      try {
        settings = getProtectionSettings(cwd);
      } catch (error: any) {
        console.warn(
          `\n⚠️  [BugZero] ${error.message}\n   Undo is going ahead with the built-in protection rules; your protect and allow lists are not applied.`
        );
      }
      const entries = undoChanges(cwd, {
        dryRun: opts.dryRun === true,
        force: opts.force === true,
        protection: createProtectedPathRules(settings),
      });
      const summary = buildUndoSummary(entries, { dryRun: opts.dryRun === true });
      console.log();
      for (const line of summary.lines) console.log(line);
      console.log();
      finish(summary.exitCode);
    } catch (error: any) {
      console.error(`
❌ [BugZero] Execution failed: ${error.message || error}`);
      finish(1);
    }
  });

// ── bugzero protect (legacy) ────────────────────────────────────────────────
program
  .command("protect")
  .description("[Deprecated] Use 'hunt' instead")
  .action(async () => {
    console.warn("⚠️  'protect' is deprecated — use 'bugzero hunt' instead.\n");
    const result = await orchestrate();
    console.log(result);
  });

// ── bugzero init ─────────────────────────────────────────────────────────────
program
  .command("init")
  .description("Set a project up for BugZero: show what it found, pick a model, and write .bugzerorc")
  .option("-p, --path <dir>", "Path to the target project", ".")
  .option("-y, --yes", "Ask nothing: use the suggested model and write the settings", false)
  .action(async (opts) => {
    try {
      const cwd = path.resolve(opts.path);
      loadProjectEnv(cwd);
      if (opts.yes !== true && (!process.stdin.isTTY || !process.stdout.isTTY)) {
        throw new Error("init asks which model to use, which needs an interactive terminal, and there is none here. Run it in a terminal, or use --yes to take the suggested model.");
      }
      const readline = await import("readline");
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        const result = await runInit({
          cwd,
          yes: opts.yes === true,
          ask: (question) => new Promise((resolve) => rl.question(question, resolve)),
          log: (line) => console.log(line),
        });
        process.exitCode = result.exitCode;
      } finally {
        rl.close();
      }
    } catch (error: any) {
      console.error(`\n❌ [BugZero] Execution failed: ${error.message || error}`);
      process.exitCode = 1;
    }
  });

// ── bugzero vibe ─────────────────────────────────────────────────────────────
program
  .command("vibe")
  .description("Select which AI model (brain) to use for resolving bugs")
  .action(async () => {
    const { getLocalConfig, saveLocalConfig } = await import("@bugzero/config");
    const readline = await import("readline");

    // Checked before anything else: a choice could not be saved into a file that cannot be read.
    let currentModel: string;
    try {
      currentModel = getLocalConfig().model || "deepseek/deepseek-chat";
    } catch (error: any) {
      console.error(`\n❌ [BugZero] Execution failed: ${error.message}`);
      process.exitCode = 1;
      return;
    }

    console.log(`\n🧠 BugZero Brain Selector`);
    console.log(`──────────────────────────────────────────────`);

    let liveIds: string[] | undefined;
    try {
      console.log("🌀 Fetching active models list from OpenRouter...");
      liveIds = await fetchLiveModelIds();
    } catch {
      console.warn("⚠️ Failed to fetch models list from OpenRouter. Using cached default list.");
    }
    const popularModels = modelChoices(liveIds);

    console.log(`\nCurrent active model: \x1b[36m${currentModel}\x1b[0m\n`);

    popularModels.forEach((m, idx) => {
      console.log(`   [${idx + 1}] ${m.name} (${m.id})`);
    });
    console.log(`   [${popularModels.length + 1}] 🖋️  Custom Model (Type manually)`);
    console.log();

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    rl.question(`Select a number (1-${popularModels.length + 1}): `, (answer) => {
      const choice = parseInt(answer.trim(), 10);
      if (isNaN(choice) || choice < 1 || choice > popularModels.length + 1) {
        console.log("❌ Invalid selection. Keeping current model.");
        rl.close();
        process.exit(1);
      }

      if (choice === popularModels.length + 1) {
        rl.question("Enter a model name (an OpenRouter id such as microsoft/phi-3-medium-128k-instruct, or claude-…, gpt-…, gemini-…, ollama/…): ", (customModel) => {
          const selected = customModel.trim();
          if (!selected) {
            console.log("❌ No model entered. Keeping current model.");
          } else {
            saveLocalConfig({ model: selected });
            console.log(`\n✅ Saved! Model set to: \x1b[32m${selected}\x1b[0m`);
            console.log(`   Saved config to: .bugzerorc`);
          }
          rl.close();
        });
      } else {
        const selected = popularModels[choice - 1].id;
        saveLocalConfig({ model: selected });
        console.log(`\n✅ Saved! Model set to: \x1b[32m${selected}\x1b[0m`);
        console.log(`   Saved config to: .bugzerorc`);
        rl.close();
      }
    });
  });

program.parse();
