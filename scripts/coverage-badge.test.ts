import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.join(__dirname, "coverage-badge.mjs");

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "coverage-badge-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function run(summary?: unknown) {
  const file = path.join(dir, "coverage-summary.json");
  if (summary !== undefined) fs.writeFileSync(file, typeof summary === "string" ? summary : JSON.stringify(summary));
  return spawnSync(process.execPath, [script, file], { encoding: "utf8" });
}

const lines = (pct: unknown) => ({ total: { lines: { pct } } });

describe("coverage-badge", () => {
  it("prints the line coverage as a shields.io endpoint badge on one line", () => {
    const result = run(lines(83.42));
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(result.stdout)).toEqual({ schemaVersion: 1, label: "coverage", message: "83.4%", color: "green" });
  });

  it("never rounds the figure up", () => {
    expect(JSON.parse(run(lines(79.99)).stdout)).toMatchObject({ message: "79.9%", color: "yellowgreen" });
  });

  it.each([
    [100, "brightgreen"],
    [90, "brightgreen"],
    [80, "green"],
    [70, "yellowgreen"],
    [60, "yellow"],
    [59.9, "orange"],
    [0, "orange"],
  ])("colours %s%% %s", (pct, color) => {
    expect(JSON.parse(run(lines(pct)).stdout)).toMatchObject({ message: `${pct}%`, color });
  });

  it.each([
    ["the file is missing", undefined],
    ["the file is not JSON", "nope"],
    ["there is no line total", { total: {} }],
    ["nothing was measured", lines("Unknown")],
  ])("fails without printing a badge when %s", (_, summary) => {
    const result = run(summary);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("coverage-badge:");
  });
});
