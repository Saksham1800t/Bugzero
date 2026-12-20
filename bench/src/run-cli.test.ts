import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { schemaProblems } from "./validate-result";

// The built runner (`pnpm build` makes bench/dist/run.js), started the way `pnpm bench` starts it.
const RUN = path.resolve(__dirname, "..", "dist", "run.js");

vi.setConfig({ testTimeout: 120_000 });

describe("bench/run.ts", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-bench-cli-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [RUN, ...args], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "", ...env } });

  it("lists the fixtures and what each needs, without running any", () => {
    const result = run(["--list"]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("js-reference-error  [javascript; needs node]");
    expect(result.stdout).toContain("go-undefined-name  [go; needs go]");
    expect(result.stdout).not.toContain("Running");
  });

  it("repairs the fixtures it is asked for, says fixed X of Y, and writes a result that matches the schema", () => {
    const json = path.join(dir, "result.json");

    const result = run(["--only", "js-reference-error,js-wrong-import-path", "--json", json]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Running 2 fixtures in replay mode (no model is contacted)");
    expect(result.stdout).toContain("fixed     js-reference-error");
    expect(result.stdout).toContain("Fixed 2 of 2 fixtures in replay mode.");
    const written = JSON.parse(fs.readFileSync(json, "utf8"));
    expect(schemaProblems(written)).toEqual([]);
    expect(written).toMatchObject({ total: 2, fixed: 2, skipped: 0, failed: 0 });
  });

  it("adds the results to the CI job summary when there is one", () => {
    const summary = path.join(dir, "summary.md");

    run(["--only", "js-reference-error"], { GITHUB_STEP_SUMMARY: summary });

    const text = fs.readFileSync(summary, "utf8");
    expect(text).toContain("## BugZero replay benchmark");
    expect(text).toContain("**Fixed 1 of 1 fixtures in replay mode.**");
  });

  it("stops with a message that lists the fixtures when one asked for does not exist", () => {
    const result = run(["--only", "no-such-fixture"]);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("No such fixture: no-such-fixture. Known: ");
    expect(result.stderr).toContain("js-reference-error");
  });

  it("stops with a message on an option it does not know, or one that is missing its value", () => {
    expect(run(["--fast"])).toMatchObject({ status: 2 });
    expect(run(["--fast"]).stderr).toContain("Unknown option --fast.");
    expect(run(["--json"]).stderr).toContain("--json needs a value.");
  });
});
