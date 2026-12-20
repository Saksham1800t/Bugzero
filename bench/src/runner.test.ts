import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIXTURES_DIR, loadFixture, loadFixtures, type Fixture, type Toolchain } from "./fixtures";
import { aiProvider } from "./native";
import { markdownSummary, passed, runBenchmark, runFixture, summaryLine, RESULT_SCHEMA_VERSION, type BenchResult, type FixtureResult } from "./runner";
import { missingToolchains } from "./toolchains";
import { schemaProblems } from "./validate-result";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

/** A fixture copied from a real one and changed: its manifest, and its tape if given. */
function variant(dir: string, from: string, id: string, change: { manifest?: (m: Record<string, any>) => void; replies?: unknown[] } = {}): Fixture {
  const target = path.join(dir, id);
  fs.cpSync(path.join(FIXTURES_DIR, from), target, { recursive: true });
  const manifestFile = path.join(target, "fixture.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  manifest.id = id;
  change.manifest?.(manifest);
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  if (change.replies) fs.writeFileSync(path.join(target, "replies.json"), JSON.stringify({ version: 1, replies: change.replies }));
  return loadFixture(target);
}

const result = (overrides: Partial<FixtureResult>): FixtureResult => ({
  id: "x",
  language: "javascript",
  title: "A fixture",
  status: "fixed",
  attempts: 1,
  recordedAttempts: 1,
  durationMs: 1200,
  ...overrides,
});

const bench = (results: FixtureResult[]): BenchResult => {
  const count = (status: string) => results.filter((item) => item.status === status).length;
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    mode: "replay",
    node: "v22.0.0",
    platform: "linux",
    total: results.length,
    fixed: count("fixed"),
    skipped: count("skipped"),
    failed: count("not-fixed") + count("error"),
    results,
  };
};

describe("missingToolchains", () => {
  it("names the ones the probe says are not there, in the order asked", () => {
    const has = (tool: Toolchain) => tool === "node" || tool === "python";

    expect(missingToolchains(["node", "go", "python", "cargo"], has)).toEqual(["go", "cargo"]);
    expect(missingToolchains(["node", "python"], has)).toEqual([]);
  });

  it("always has Node.js, which is running this, whatever else is installed", () => {
    expect(missingToolchains(["node"])).toEqual([]);
  });
});

describe("runFixture", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-runner-test-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const fixture = (id = "js-reference-error") => loadFixtures().find((item) => item.id === id) as Fixture;

  it("repairs a fixture from its recorded replies and says how many attempts that took", async () => {
    const outcome = await runFixture(fixture());

    expect(outcome).toMatchObject({ id: "js-reference-error", language: "javascript", status: "fixed", attempts: 1, recordedAttempts: 1 });
    expect(outcome.note).toBeUndefined();
    expect(outcome.durationMs).toBeGreaterThan(0);
  });

  it("counts both attempts of a fixture that needs two", async () => {
    expect(await runFixture(fixture("js-two-bugs"))).toMatchObject({ status: "fixed", attempts: 2, recordedAttempts: 2 });
  });

  it("skips a fixture whose toolchain is not installed, without making a copy of the project", async () => {
    const made = vi.spyOn(fs, "mkdtempSync");

    const outcome = await runFixture(fixture(), { probe: () => false });

    expect(outcome).toMatchObject({ status: "skipped", attempts: 0, note: "needs node, which is not installed here" });
    expect(made).not.toHaveBeenCalled();
    made.mockRestore();
  });

  it("says which toolchains are missing when there are several", async () => {
    const two = variant(dir, "js-reference-error", "needs-two", { manifest: (m) => (m.needs = ["go", "cargo"]) });

    expect((await runFixture(two, { probe: () => false })).note).toBe("needs go and cargo, which are not installed here");
  });

  it("reports an error, and does not repair anything, when the project does not fail the way the fixture says", async () => {
    const wrong = variant(dir, "js-reference-error", "wrong-error", { manifest: (m) => (m.fails.contains = "a different error") });

    const outcome = await runFixture(wrong);

    expect(outcome.status).toBe("error");
    expect(outcome.note).toContain('it did not fail as described: expected "a different error" from build, got build');
    expect(outcome.attempts).toBe(0);
  });

  it("reports an error when the project already passes", async () => {
    const passing = variant(dir, "js-reference-error", "passing");
    fs.writeFileSync(path.join(passing.projectDir, "src", "price.js"), "function formatPrice(a, c) { return c + ' ' + a.toFixed(2); }\nmodule.exports = { formatPrice };\n");

    expect(await runFixture(passing)).toMatchObject({ status: "error", note: "the project passes, so there is nothing to repair" });
  });

  it("says not fixed, and why, when the recorded fix does not repair it", async () => {
    const useless = variant(dir, "js-reference-error", "useless-fix", {
      replies: [
        { content: { rootCause: "x", explanation: "x", patches: [{ filePath: "src/price.js", search: "function formatPrice", replace: "function  formatPrice" }] } },
        { content: "report" },
      ],
    });

    const outcome = await runFixture(useless);

    expect(outcome.status).toBe("not-fixed");
    expect(outcome.attempts).toBe(1);
    expect(outcome.note).toBeTruthy();
  });

  it("reports an error, not an exception, when something goes wrong while setting up", async () => {
    // A command that wants Python, in a fixture that does not say it needs it.
    const broken = variant(dir, "js-reference-error", "bad-config", { manifest: (m) => (m.config = { commands: { build: "{python} x.py" } }) });

    expect(await runFixture(broken)).toMatchObject({ status: "error", note: "This fixture runs Python, and no Python was found." });
  });

  it("puts the console and the provider back as they were, and removes its copy of the project", async () => {
    const log = console.log;
    const made = vi.spyOn(fs, "mkdtempSync");

    await runFixture(fixture());

    const copy = made.mock.results.map((made) => String(made.value)).find((name) => path.basename(name).startsWith("bugzero-bench-js-reference-error-"));
    made.mockRestore();
    expect(copy).toBeDefined();
    expect(fs.existsSync(copy as string)).toBe(false);
    expect(console.log).toBe(log);
    const real = aiProvider.createProvider({ openrouter: { invoke: async () => ({ content: "from the service", model: "m" }) } });
    expect((await real.invoke("p", { model: "a/b" })).content).toBe("from the service");
  });
});

describe("runBenchmark", () => {
  it("counts what was fixed, skipped and not fixed, over the fixtures it was given", async () => {
    const all = loadFixtures();
    const some = [all.find((f) => f.id === "js-reference-error"), all.find((f) => f.id === "go-undefined-name")] as Fixture[];

    // Go is said not to be installed, whatever this machine has.
    const outcome = await runBenchmark(some, { probe: (tool) => tool === "node" });

    expect(outcome).toMatchObject({ schemaVersion: 1, mode: "replay", total: 2, fixed: 1, skipped: 1, failed: 0, node: process.version, platform: process.platform });
    expect(outcome.results.map((item) => [item.id, item.status])).toEqual([
      ["js-reference-error", "fixed"],
      ["go-undefined-name", "skipped"],
    ]);
    expect(schemaProblems(outcome)).toEqual([]);
  });
});

describe("summaryLine", () => {
  it("says fixed X of Y, where Y is what ran", () => {
    expect(summaryLine(bench([result({ id: "a" }), result({ id: "b" }), result({ id: "c", status: "not-fixed", note: "n" })]))).toBe(
      "Fixed 2 of 3 fixtures in replay mode."
    );
  });

  it("leaves skipped fixtures out of the count and says how many there were", () => {
    expect(summaryLine(bench([result({}), result({ id: "b", status: "skipped", note: "n" }), result({ id: "c", status: "skipped", note: "n" })]))).toBe(
      "Fixed 1 of 1 fixtures in replay mode, 2 skipped."
    );
  });

  it("counts an error as a fixture that ran and was not fixed", () => {
    expect(summaryLine(bench([result({}), result({ id: "b", status: "error", note: "n" })]))).toBe("Fixed 1 of 2 fixtures in replay mode.");
  });
});

describe("passed", () => {
  it("passes when everything that ran was fixed, and a skip only counts against it with strict", () => {
    const skipped = bench([result({}), result({ id: "b", status: "skipped", note: "n" })]);

    expect(passed(skipped, false)).toBe(true);
    expect(passed(skipped, true)).toBe(false);
    expect(passed(bench([result({})]), true)).toBe(true);
  });

  it("fails when anything ran and was not fixed, or did not run as described", () => {
    expect(passed(bench([result({}), result({ id: "b", status: "not-fixed", note: "n" })]), false)).toBe(false);
    expect(passed(bench([result({ status: "error", note: "n" })]), false)).toBe(false);
  });
});

describe("markdownSummary", () => {
  it("has the summary line and a row for each fixture, with the note", () => {
    const text = markdownSummary(bench([result({ id: "a", durationMs: 2500 }), result({ id: "b", language: "go", status: "skipped", note: "needs go | not here", attempts: 0 })]));

    expect(text).toContain("**Fixed 1 of 1 fixtures in replay mode, 1 skipped.**");
    expect(text).toContain("| a | javascript | ✅ fixed | 1 | 2.5 s |  |");
    expect(text).toContain("| b | go | ⏭️ skipped |  | 1.2 s | needs go \\| not here |");
    expect(text).toContain("not any model");
  });
});

describe("the result document", () => {
  const good = () => bench([result({ id: "a" }), result({ id: "b", status: "skipped", note: "n", attempts: 0 }), result({ id: "c", status: "not-fixed", note: "n" })]);

  it("is valid for every kind of result", () => {
    expect(schemaProblems(good())).toEqual([]);
    expect(schemaProblems(bench([]))).toEqual([]);
    expect(schemaProblems(bench([result({ status: "error", note: "boom", attempts: 0 })]))).toEqual([]);
  });

  it("asks for every field, so removing any one is caught", () => {
    for (const key of Object.keys(good())) {
      const broken = { ...good() } as Record<string, unknown>;
      delete broken[key];
      expect(schemaProblems(broken), key).not.toEqual([]);
    }
    for (const key of ["id", "language", "title", "status", "attempts", "recordedAttempts", "durationMs"]) {
      const doc = good();
      delete (doc.results[0] as unknown as Record<string, unknown>)[key];
      expect(schemaProblems(doc), key).not.toEqual([]);
    }
  });

  it("refuses an unknown status, another version or mode, and a fixed result with a note or any other without one", () => {
    expect(schemaProblems({ ...good(), schemaVersion: 2 })).not.toEqual([]);
    expect(schemaProblems({ ...good(), mode: "live" })).not.toEqual([]);
    expect(schemaProblems(bench([result({ status: "done" as never })]))).not.toEqual([]);
    expect(schemaProblems(bench([result({ note: "why" })]))).not.toEqual([]);
    expect(schemaProblems(bench([result({ status: "not-fixed" })]))).not.toEqual([]);
  });

  it("lets fields be added later, so a newer result still reads", () => {
    expect(schemaProblems({ ...good(), models: ["x"] })).toEqual([]);
  });

  it("is what the runner writes, field for field", () => {
    const doc = good();
    const props = Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "result.schema.json"), "utf8")).properties);

    expect(Object.keys(doc).sort()).toEqual([...props].sort());
  });
});
