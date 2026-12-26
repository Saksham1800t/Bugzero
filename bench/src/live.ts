// The live benchmark: the same broken projects as the replay benchmark, repaired by real models. Every request is
// sent to the model's service and may cost money, and the model's changes are built and tested on this machine.
import fs from "fs";
import os from "os";
import path from "path";
import { prepareProject, type Fixture } from "./fixtures";
import { aiProvider, core } from "./native";
import { firstFailure, silenced } from "./runner";
import { missingToolchains, pythonCommand, type Probe } from "./toolchains";

export const LIVE_SCHEMA_VERSION = 1;

export type LiveStatus =
  /** Everything passes, and only files the fix needs were changed */
  | "fixed"
  /** Everything passes, but another file was changed too, so it may have passed by weakening a check */
  | "fixed-elsewhere"
  /** The model answered, and something still fails */
  | "not-fixed"
  /** Could not run here: something it needs is not installed */
  | "skipped"
  /** No verdict on the model: a request failed, or the fixture did not fail the way it says */
  | "error";

export interface LiveRun {
  model: string;
  id: string;
  language: string;
  /** 1 for the first run of this fixture with this model */
  run: number;
  status: LiveStatus;
  attempts: number;
  /** Tokens the fix attempts used; the request that writes the report is not counted */
  promptTokens: number;
  completionTokens: number;
  durationMs: number;
  note?: string;
}

export interface LiveResult {
  schemaVersion: typeof LIVE_SCHEMA_VERSION;
  mode: "live";
  /** The BugZero version the run used */
  bugzero: string;
  date: string;
  node: string;
  platform: string;
  maxAttempts: number;
  runs: number;
  models: string[];
  fixtures: string[];
  results: LiveRun[];
}

export interface LiveOptions {
  maxAttempts: number;
  /** For each build, lint or test command: a model's change can leave code that never ends */
  timeoutSeconds: number;
  maxTokens?: number;
  /** Whether a toolchain can be run here. Defaults to trying it. */
  probe?: Probe;
}

export interface LiveArgs {
  models: string[];
  only: string[];
  runs: number;
  maxAttempts: number;
  timeoutSeconds: number;
  maxTokens?: number;
  json?: string;
  markdown?: string;
}

const NUMBERS = { "--runs": "runs", "--max-attempts": "maxAttempts", "--timeout": "timeoutSeconds", "--max-tokens": "maxTokens" } as const;

export function parseLiveArgs(argv: string[]): LiveArgs {
  const args: LiveArgs = { models: [], only: [], runs: 1, maxAttempts: 3, timeoutSeconds: 120 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new Error(`${arg} needs a value.`);
      return next;
    };
    if (arg === "--model") args.models.push(...value().split(",").filter(Boolean));
    else if (arg === "--only") args.only.push(...value().split(",").filter(Boolean));
    else if (arg === "--json") args.json = value();
    else if (arg === "--markdown") args.markdown = value();
    else if (arg in NUMBERS) {
      const given = value();
      const number = Number(given);
      if (!Number.isInteger(number) || number < 1) throw new Error(`${arg} must be a whole number of 1 or more (received ${given}).`);
      args[NUMBERS[arg as keyof typeof NUMBERS]] = number;
    } else {
      throw new Error(`Unknown option ${arg}. Use --model, --only, --runs, --max-attempts, --timeout, --max-tokens, --json or --markdown.`);
    }
  }
  args.models = [...new Set(args.models)];
  if (args.models.length === 0) throw new Error("Name at least one model with --model. There is no default, as each request may cost money.");
  return args;
}

/** The environment variable a model needs and does not have, or undefined when it can be asked. */
export function missingKey(model: string, env: NodeJS.ProcessEnv): string | undefined {
  const accepted = {
    anthropic: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"],
    gemini: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    openai: ["OPENAI_API_KEY"],
    openrouter: ["OPENROUTER_API_KEY"],
    ollama: [],
  }[aiProvider.providerFor(model)];
  return accepted.length === 0 || accepted.some((name) => env[name]) ? undefined : accepted[0];
}

/** Writes the model into the copy's .bugzerorc, keeping what the fixture set there. */
function chooseModel(cwd: string, model: string): void {
  const file = path.join(cwd, ".bugzerorc");
  const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  fs.writeFileSync(file, JSON.stringify({ ...config, model }, null, 2) + "\n");
}

/** The files a repair changed that the fixture's fix does not need. */
function unexpectedFiles(cwd: string, fixture: Fixture, patches: { filePath: string }[]): string[] {
  const relative = (file: string) => path.relative(cwd, path.resolve(cwd, file)).split(path.sep).join("/");
  const expected = new Set(fixture.fixes.map((file) => file.toLowerCase()));
  return [...new Set(patches.map((patch) => relative(patch.filePath)))].filter((file) => !expected.has(file.toLowerCase()));
}

/** Runs one fixture once with one model. It never throws: whatever went wrong is the result. */
export async function runLiveFixture(fixture: Fixture, model: string, options: LiveOptions, run = 1): Promise<LiveRun> {
  const started = Date.now();
  const finish = (status: LiveStatus, extra: Partial<LiveRun> = {}): LiveRun => ({
    model,
    id: fixture.id,
    language: fixture.language,
    run,
    status,
    attempts: 0,
    promptTokens: 0,
    completionTokens: 0,
    ...extra,
    durationMs: Date.now() - started,
  });

  const missing = missingToolchains(fixture.needs, options.probe);
  if (missing.length > 0) return finish("skipped", { note: `needs ${missing.join(" and ")}, not installed here` });

  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), `bugzero-live-${fixture.id}-`));
  const { timeoutSeconds, maxAttempts, maxTokens } = options;
  try {
    prepareProject(fixture, cwd, { python: fixture.needs.includes("python") ? pythonCommand() : undefined });
    chooseModel(cwd, model);
    const check = async () => firstFailure(await silenced(() => core.orchestrate({ cwd, quiet: true, timeoutSeconds })));

    const before = await check();
    if (before === undefined || before.step !== fixture.fails.step || !before.output.includes(fixture.fails.contains)) {
      return finish("error", { note: "the fixture did not fail as it describes, so it says nothing about the model" });
    }

    const repaired = await silenced(() => core.orchestrateAndFix({ cwd, maxAttempts, timeoutSeconds, maxTokens }));
    const spent = {
      attempts: repaired.attempts,
      promptTokens: ("promptTokens" in repaired ? repaired.promptTokens : 0) ?? 0,
      completionTokens: ("completionTokens" in repaired ? repaired.completionTokens : 0) ?? 0,
    };

    const after = await check();
    if (!repaired.success || after) {
      return finish("not-fixed", { ...spent, note: after ? `${after.step} still fails` : "the repair did not succeed" });
    }
    const patches = "appliedFix" in repaired ? (repaired.appliedFix?.patches ?? []) : [];
    const unexpected = unexpectedFiles(cwd, fixture, patches);
    if (unexpected.length > 0) return finish("fixed-elsewhere", { ...spent, note: `also changed ${unexpected.join(", ")}` });
    return finish("fixed", spent);
  } catch (error) {
    return finish("error", { note: error instanceof Error ? error.message : String(error) });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

function bugzeroVersion(): string {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "..", "apps", "bugzero", "package.json"), "utf8")).version;
}

/** Every model on every fixture, one after another. `onRun` is told of each run, with the results so far. */
export async function runComparison(
  fixtures: Fixture[],
  models: string[],
  options: LiveOptions & { runs: number },
  onRun?: (run: LiveRun, sofar: LiveResult) => void
): Promise<LiveResult> {
  const result: LiveResult = {
    schemaVersion: LIVE_SCHEMA_VERSION,
    mode: "live",
    bugzero: bugzeroVersion(),
    date: new Date().toISOString().slice(0, 10),
    node: process.version,
    platform: process.platform,
    maxAttempts: options.maxAttempts,
    runs: options.runs,
    models,
    fixtures: fixtures.map((fixture) => fixture.id),
    results: [],
  };
  for (const model of models) {
    for (const fixture of fixtures) {
      for (let run = 1; run <= options.runs; run++) {
        const done = await runLiveFixture(fixture, model, options, run);
        result.results.push(done);
        onRun?.(done, result);
      }
    }
  }
  return result;
}

export interface ModelTotals {
  model: string;
  /** Runs that judge the model: all but the errors and the skips */
  attempted: number;
  fixed: number;
  elsewhere: number;
  notFixed: number;
  errors: number;
  skipped: number;
  /** Fix attempts per run that judges the model */
  averageAttempts: number;
  /** Prompt and completion tokens of all fix attempts */
  tokens: number;
}

export function modelTotals(result: LiveResult): ModelTotals[] {
  return result.models.map((model) => {
    const runs = result.results.filter((run) => run.model === model);
    const count = (status: LiveStatus) => runs.filter((run) => run.status === status).length;
    const judged = runs.filter((run) => run.status !== "error" && run.status !== "skipped");
    return {
      model,
      attempted: judged.length,
      fixed: count("fixed"),
      elsewhere: count("fixed-elsewhere"),
      notFixed: count("not-fixed"),
      errors: count("error"),
      skipped: count("skipped"),
      averageAttempts: judged.length === 0 ? 0 : judged.reduce((sum, run) => sum + run.attempts, 0) / judged.length,
      tokens: runs.reduce((sum, run) => sum + run.promptTokens + run.completionTokens, 0),
    };
  });
}

const MARKS: Record<LiveStatus, string> = {
  fixed: "✅",
  "fixed-elsewhere": "⚠️ other files",
  "not-fixed": "❌",
  skipped: "⏭️",
  error: "error",
};

/** The results as Markdown: a row per model, then a row per fixture. */
export function liveMarkdown(result: LiveResult): string {
  const cell = (text: string) => text.replace(/\|/g, "\\|");
  const fixtureCell = (id: string, model: string) => {
    const runs = result.results.filter((run) => run.id === id && run.model === model);
    if (runs.length === 0) return "";
    if (result.runs === 1) return MARKS[runs[0].status];
    return `${runs.filter((run) => run.status === "fixed").length}/${runs.length}`;
  };
  const languageOf = (id: string) => result.results.find((run) => run.id === id)?.language ?? "";

  return [
    "## BugZero live benchmark",
    "",
    `BugZero ${result.bugzero}, ${result.date}, Node.js ${result.node} on ${result.platform}. Up to ${result.maxAttempts} fix attempts, ${result.runs} run${result.runs === 1 ? "" : "s"} of each fixture.`,
    "",
    "| Model | Fixed | Passes after changing other files | Not fixed | Errors | Average attempts | Tokens (fix attempts) |",
    "|---|---|---|---|---|---|---|",
    ...modelTotals(result).map(
      (total) =>
        `| ${cell(total.model)} | ${total.attempted === 0 ? "none ran" : `${total.fixed} of ${total.attempted}`} | ${total.elsewhere} | ${total.notFixed} | ${total.errors} | ${total.averageAttempts.toFixed(1)} | ${total.tokens} |`
    ),
    "",
    `| Fixture | Language | ${result.models.map(cell).join(" | ")} |`,
    `|---|---|${result.models.map(() => "---|").join("")}`,
    ...result.fixtures.map((id) => `| ${id} | ${languageOf(id)} | ${result.models.map((model) => fixtureCell(id, model)).join(" | ")} |`),
    "",
    '"Fixed" means build, lint and test pass and only the files the fix needs were changed. These are small projects',
    "with one or two mistakes each, so a high score does not mean a model can repair a large codebase.",
    "",
  ].join("\n");
}
