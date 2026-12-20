import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyProject, loadFixtures, type Fixture } from "./fixtures";
import { aiProvider, core } from "./native";

// Each fixture is checked, then repaired with its recorded replies, the real build, lint and test commands and the
// real patcher running on a copy in the temp folder. Only the model is replaced. The replay is set for the whole
// process, so these run one after another, and no key is needed.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const { overrideProvider, ReplayProvider } = aiProvider;
const { orchestrate, orchestrateAndFix } = core;

// Only the fixtures that need nothing but Node.js: the ones for other languages run in the benchmark job (see
// runner.test.ts for how they are told apart), where Python, Go, Rust and Java are installed.
const fixtures = loadFixtures().filter((fixture) => fixture.needs.every((tool) => tool === "node"));

/** Each file's text, by the file's path in the project. */
const readAll = (dir: string, files: string[]) =>
  Object.fromEntries(files.map((file) => [file, fs.readFileSync(path.join(dir, file), "utf8")]));

describe("running the fixtures offline", () => {
  let work: string;

  beforeEach(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-bench-"));
    for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  });
  afterEach(() => {
    overrideProvider(undefined);
    vi.restoreAllMocks();
    fs.rmSync(work, { recursive: true, force: true });
  });

  const project = (fixture: Fixture, name: string) => {
    const dest = path.join(work, name);
    copyProject(fixture, dest);
    return dest;
  };

  /** The step results of a copy of the fixture, before anything is repaired. */
  const check = async (cwd: string) => {
    const { build, lint, test } = await orchestrate({ cwd, quiet: true });
    return { build, lint, test };
  };

  const rescue = async (fixture: Fixture, cwd: string) => {
    const replay = new ReplayProvider(fixture.tape);
    overrideProvider(replay);
    const result = await orchestrateAndFix({ cwd, maxAttempts: fixture.attempts });
    overrideProvider(undefined);
    return { result, replay };
  };

  describe.each(fixtures.map((fixture) => [fixture.id, fixture] as const))("%s", (_id, fixture) => {
    it("fails at the step it says, with the error it says, every time it is run", async () => {
      for (const name of ["first", "second"]) {
        const steps = await check(project(fixture, name));

        const failing = Object.entries(steps).filter(([, step]) => step.success === false && !step.skipped);
        expect(failing.map(([step]) => step)[0], name).toBe(fixture.fails.step);
        expect(steps[fixture.fails.step].output, name).toContain(fixture.fails.contains);
      }
    });

    it("is repaired by replaying its recorded replies, the same way each time, with no model contacted", async () => {
      const outcomes = [];
      for (const name of ["run-1", "run-2"]) {
        const cwd = project(fixture, name);

        const { result, replay } = await rescue(fixture, cwd);

        expect(result.success, name).toBe(true);
        expect(result.attempts, name).toBe(fixture.attempts);
        // The fixes, then the one request that writes the report: every recorded reply was asked for, and no more.
        expect(replay.calls, name).toHaveLength(fixture.attempts + 1);
        expect(replay.remaining, name).toBe(0);
        // What failed is what the model was shown.
        expect(replay.calls[0].prompt, name).toContain(fixture.fails.contains);

        const after = await check(cwd);
        expect([after.build.success, after.lint.success, after.test.success], name).toEqual([true, true, true]);
        for (const file of fixture.fixes) {
          expect(fs.readFileSync(path.join(cwd, file), "utf8"), file).not.toBe(fs.readFileSync(path.join(fixture.projectDir, file), "utf8"));
        }
        outcomes.push({ files: readAll(cwd, fixture.fixes), patches: result.appliedFix?.patches, attempts: result.attempts });
      }

      expect(outcomes[1]).toEqual(outcomes[0]);
    });
  });

  it("leaves the fixtures themselves as they were", async () => {
    const before = readAll(fixtures[0].projectDir, fixtures[0].fixes);

    await rescue(fixtures[0], project(fixtures[0], "untouched"));

    expect(readAll(fixtures[0].projectDir, fixtures[0].fixes)).toEqual(before);
  });
});
