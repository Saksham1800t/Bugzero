// Runs each fixture the way a user's failing project would be repaired, with the model replaced by the recorded
// replies, and reports how many were fixed. Only the model is fake: the build, lint and test commands, the patcher and
// the repair loop are the real ones, running on a copy of the project in the temp folder.
import fs from "fs";
import os from "os";
import path from "path";
import { prepareProject, type Fixture, type FixtureStep } from "./fixtures";
import { aiProvider, core } from "./native";
import { missingToolchains, pythonCommand, type Probe } from "./toolchains";

/** The version of the result document `bench/run.ts` can write. */
export const RESULT_SCHEMA_VERSION = 1;

export type FixtureStatus =
  /** Repaired by its recorded replies, and everything passes afterwards */
  | "fixed"
  /** Ran, and the replies did not repair it */
  | "not-fixed"
  /** Could not run here: something it needs is not installed */
  | "skipped"
  /** Did not run as the fixture describes: it did not fail the way it says, or something went wrong */
  | "error";

export interface FixtureResult {
  id: string;
  language: string;
  title: string;
  status: FixtureStatus;
  /** How many fix attempts were made */
  attempts: number;
  /** How many the recorded replies allow */
  recordedAttempts: number;
  durationMs: number;
  /** Why, for anything but fixed */
  note?: string;
}

export interface BenchResult {
  schemaVersion: typeof RESULT_SCHEMA_VERSION;
  /** Only the replay of recorded replies exists so far */
  mode: "replay";
  /** The Node.js version and platform the run was on */
  node: string;
  platform: string;
  /** Every fixture asked for */
  total: number;
  fixed: number;
  skipped: number;
  /** Ran and were not fixed, or did not run as described */
  failed: number;
  results: FixtureResult[];
}

interface StepLike {
  success: boolean;
  skipped?: boolean;
  disabled?: boolean;
  noCommand?: boolean;
  output?: string;
}

const ORDER: FixtureStep[] = ["build", "lint", "test"];

/** The first step, in the order build, lint, test, that really ran and failed. */
export function firstFailure(steps: Record<FixtureStep, StepLike>): { step: FixtureStep; output: string } | undefined {
  for (const step of ORDER) {
    const result = steps[step];
    if (result.success === false && !result.skipped && !result.disabled && !result.noCommand) {
      return { step, output: result.output ?? "" };
    }
  }
  return undefined;
}

/** Runs `work` with BugZero's own console output switched off, and puts the console back. */
export async function silenced<T>(work: () => Promise<T>): Promise<T> {
  const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const none = () => {};
  Object.assign(console, { log: none, info: none, warn: none, error: none });
  try {
    return await work();
  } finally {
    Object.assign(console, saved);
  }
}

export interface RunOptions {
  /** Whether a toolchain can be run here. Defaults to trying it. */
  probe?: Probe;
}

/** Runs one fixture. It never throws: whatever went wrong is the result. */
export async function runFixture(fixture: Fixture, options: RunOptions = {}): Promise<FixtureResult> {
  const base = { id: fixture.id, language: fixture.language, title: fixture.title, recordedAttempts: fixture.attempts };
  const started = Date.now();
  const finish = (status: FixtureStatus, attempts: number, note?: string): FixtureResult => ({
    ...base,
    status,
    attempts,
    durationMs: Date.now() - started,
    ...(note === undefined ? {} : { note }),
  });

  const missing = missingToolchains(fixture.needs, options.probe);
  if (missing.length > 0) return finish("skipped", 0, `needs ${missing.join(" and ")}, which ${missing.length === 1 ? "is" : "are"} not installed here`);

  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), `bugzero-bench-${fixture.id}-`));
  const replay = new aiProvider.ReplayProvider(fixture.tape);
  try {
    prepareProject(fixture, cwd, { python: fixture.needs.includes("python") ? pythonCommand() : undefined });

    const before = firstFailure(await silenced(() => core.orchestrate({ cwd, quiet: true })));
    if (before === undefined) return finish("error", 0, "the project passes, so there is nothing to repair");
    if (before.step !== fixture.fails.step || !before.output.includes(fixture.fails.contains)) {
      return finish("error", 0, `it did not fail as described: expected "${fixture.fails.contains}" from ${fixture.fails.step}, got ${before.step}`);
    }

    aiProvider.overrideProvider(replay);
    const repaired = await silenced(() => core.orchestrateAndFix({ cwd, maxAttempts: fixture.attempts }));
    aiProvider.overrideProvider(undefined);

    const after = await silenced(() => core.orchestrate({ cwd, quiet: true }));
    const stillFailing = firstFailure(after);
    if (!repaired.success) return finish("not-fixed", repaired.attempts, repaired.error ?? "the repair did not succeed");
    if (stillFailing) return finish("not-fixed", repaired.attempts, `${stillFailing.step} still fails after the repair`);
    if (replay.remaining !== 0) return finish("not-fixed", repaired.attempts, `${replay.remaining} recorded replies were never asked for`);
    return finish("fixed", repaired.attempts);
  } catch (error) {
    return finish("error", 0, error instanceof Error ? error.message : String(error));
  } finally {
    aiProvider.overrideProvider(undefined);
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

/** Runs the fixtures one after another, since the replay is set for the whole process. */
export async function runBenchmark(fixtures: Fixture[], options: RunOptions = {}): Promise<BenchResult> {
  const results: FixtureResult[] = [];
  for (const fixture of fixtures) results.push(await runFixture(fixture, options));

  const count = (status: FixtureStatus) => results.filter((result) => result.status === status).length;
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    mode: "replay",
    node: process.version,
    platform: process.platform,
    total: results.length,
    fixed: count("fixed"),
    skipped: count("skipped"),
    failed: count("not-fixed") + count("error"),
    results,
  };
}

/** Whether the run was a success: everything that ran was fixed, and with `strict` nothing was left out. */
export function passed(result: BenchResult, strict: boolean): boolean {
  return result.failed === 0 && (!strict || result.skipped === 0);
}

/** The one line that says how the run went. */
export function summaryLine(result: BenchResult): string {
  const ran = result.total - result.skipped;
  const skipped = result.skipped > 0 ? `, ${result.skipped} skipped` : "";
  return `Fixed ${result.fixed} of ${ran} fixtures in replay mode${skipped}.`;
}

const STATUS_TEXT: Record<FixtureStatus, string> = {
  fixed: "✅ fixed",
  "not-fixed": "❌ not fixed",
  skipped: "⏭️ skipped",
  error: "⚠️ error",
};

/** The results as a Markdown table under the summary line, for a CI job's summary. */
export function markdownSummary(result: BenchResult): string {
  const rows = result.results.map((item) => {
    const note = item.note ? item.note.replace(/\|/g, "\\|").replace(/\s+/g, " ") : "";
    return `| ${item.id} | ${item.language} | ${STATUS_TEXT[item.status]} | ${item.status === "skipped" ? "" : item.attempts} | ${(item.durationMs / 1000).toFixed(1)} s | ${note} |`;
  });
  return [
    "## BugZero replay benchmark",
    "",
    `**${summaryLine(result)}**`,
    "",
    "| Fixture | Language | Result | Attempts | Time | Note |",
    "|---|---|---|---|---|---|",
    ...rows,
    "",
    "The replies are recorded by hand, so this checks the repair loop, not any model.",
    "",
  ].join("\n");
}
