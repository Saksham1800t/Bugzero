import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyProject, FIXTURES_DIR, loadFixture, loadFixtures } from "./fixtures";

const fixtures = loadFixtures();

/** Every file under a folder, as folder-relative paths with forward slashes. */
function filesUnder(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full, base) : [path.relative(base, full).split(path.sep).join("/")];
  });
}

const readAll = (dir: string, files: string[]) => Object.fromEntries(files.map((file) => [file, fs.readFileSync(path.join(dir, file), "utf8")]));

describe("the fixtures folder", () => {
  it("has fixtures to run, in more than one kind of failure", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(5);
    expect(new Set(fixtures.map((fixture) => fixture.fails.step))).toEqual(new Set(["build", "test"]));
  });

  it("names every fixture by its folder, so no two are the same", () => {
    const ids = fixtures.map((fixture) => fixture.id);

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(fs.readdirSync(FIXTURES_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort());
  });

  it.each(fixtures.map((fixture) => [fixture.id, fixture] as const))("%s: has only plain project files and LF line endings", (_id, fixture) => {
    const folder = path.dirname(fixture.projectDir);
    const files = filesUnder(folder);

    expect(files.filter((file) => /node_modules|(^|\/)dist\/|\.opspilot\.bak|\.env|bugzero-report|\.bugzerorc/.test(file))).toEqual([]);
    for (const file of files) {
      expect(fs.readFileSync(path.join(folder, file), "utf8"), file).not.toContain("\r");
    }
    // The line endings are kept the same on every machine by this file.
    expect(fs.readFileSync(path.join(FIXTURES_DIR, ".gitattributes"), "utf8")).toContain("* text eol=lf");
  });

  it.each(fixtures.map((fixture) => [fixture.id, fixture] as const))("%s: has recorded patches for the files it says it fixes, and nothing else", (_id, fixture) => {
    const patched = fixture.tape.replies
      .slice(0, fixture.attempts)
      .flatMap((reply) => (reply.content as { patches: { filePath: string }[] }).patches.map((patch) => patch.filePath));

    expect([...new Set(patched)].sort()).toEqual([...fixture.fixes].sort());
    for (const file of fixture.fixes) expect(fs.existsSync(path.join(fixture.projectDir, file)), file).toBe(true);
  });
});

describe("loadFixture", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-bench-load-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** A copy of a real fixture, named `name`, with `change` applied to its manifest. */
  const variant = (change: (manifest: Record<string, unknown>) => void, name = "js-reference-error") => {
    const target = path.join(dir, name);
    fs.cpSync(path.join(FIXTURES_DIR, "js-reference-error"), target, { recursive: true });
    const manifestFile = path.join(target, "fixture.json");
    const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    manifest.id = name;
    change(manifest);
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    return target;
  };

  it("reads a good fixture, and counts its fix attempts as every reply but the report", () => {
    const fixture = loadFixture(variant(() => {}));

    expect(fixture).toMatchObject({ id: "js-reference-error", language: "javascript", fails: { step: "build" }, attempts: 1 });
    expect(fixture.tape.replies).toHaveLength(2);
  });

  it("rejects a folder whose name is not the fixture's id", () => {
    expect(() => loadFixture(variant((manifest) => (manifest.id = "js-reference-error"), "other-name"))).toThrow('Fixture other-name: "id" in fixture.json is "js-reference-error", but the folder is named other-name.');
  });

  it("rejects a step that is not build, lint or test", () => {
    expect(() => loadFixture(variant((manifest) => (manifest.fails = { step: "deploy", contains: "x" })))).toThrow('"fails.step" must be one of build, lint, test.');
  });

  it("rejects a missing description, expected error text or file list", () => {
    expect(() => loadFixture(variant((manifest) => delete manifest.description))).toThrow('"description" must be some text.');
    expect(() => loadFixture(variant((manifest) => (manifest.fails = { step: "build", contains: "" })))).toThrow('"fails.contains" must be some text.');
    expect(() => loadFixture(variant((manifest) => (manifest.fixes = [])))).toThrow('"fixes" must list the files');
  });

  it("rejects a fixture with no project, a tape that is not valid, or no report reply", () => {
    const noProject = variant(() => {});
    fs.rmSync(path.join(noProject, "project", "package.json"));
    expect(() => loadFixture(noProject)).toThrow("project/package.json is missing.");

    const badTape = variant(() => {}, "bad-tape");
    fs.writeFileSync(path.join(badTape, "replies.json"), '{"version": 9, "replies": []}');
    expect(() => loadFixture(badTape)).toThrow("only version 1 is supported");

    const noReport = variant(() => {}, "no-report");
    fs.writeFileSync(path.join(noReport, "replies.json"), '{"version": 1, "replies": [{"content": "x"}]}');
    expect(() => loadFixture(noReport)).toThrow("needs at least one fix reply and the report reply after it.");
  });

  it("copies the broken project and leaves the fixture as it was", () => {
    const fixture = loadFixture(variant(() => {}));
    const dest = path.join(dir, "copy");

    copyProject(fixture, dest);
    fs.writeFileSync(path.join(dest, "src", "price.js"), "changed");

    expect(fs.readFileSync(path.join(fixture.projectDir, "src", "price.js"), "utf8")).toContain("curency");
  });
});
