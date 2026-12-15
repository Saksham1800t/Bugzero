import fs from "fs";
import os from "os";
import path from "path";
import { createProtectedPathRules } from "@opspilot/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildAnalysisPrompt, listContextFiles } from "./analyze-build";
import { buildTriagePrompt, MAX_TRIAGE_FILES, parseTriageReply } from "./triage";

const OFFERED = ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"];

describe("parseTriageReply", () => {
  it("takes the files from the JSON object asked for", () => {
    expect(parseTriageReply('{"files": ["src/a.ts", "src/c.ts"]}', OFFERED)).toEqual(["src/a.ts", "src/c.ts"]);
  });

  it("copes with a code fence and with text around the JSON", () => {
    expect(parseTriageReply('Sure!\n```json\n{"files": ["src/b.ts"]}\n```\nHope that helps.', OFFERED)).toEqual(["src/b.ts"]);
  });

  it("accepts a bare list of paths", () => {
    expect(parseTriageReply('["src/d.ts", "src/a.ts"]', OFFERED)).toEqual(["src/a.ts", "src/d.ts"]);
  });

  it("returns the files in the order they were offered, each once", () => {
    expect(parseTriageReply('{"files": ["src/c.ts", "src/a.ts", "src/c.ts"]}', OFFERED)).toEqual(["src/a.ts", "src/c.ts"]);
  });

  it("reads Windows separators and a leading ./ as the listed path", () => {
    expect(parseTriageReply('{"files": ["src\\\\a.ts", "./src/b.ts"]}', OFFERED)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("drops files that were never offered, so the model cannot add files to the prompt", () => {
    expect(parseTriageReply('{"files": ["src/a.ts", ".env", "../outside.ts", "src/z.ts"]}', OFFERED)).toEqual(["src/a.ts"]);
  });

  it.each([
    ["an empty choice", '{"files": []}'],
    ["only files never offered", '{"files": [".env"]}'],
    ["no JSON", "I would read a.ts and b.ts."],
    ["broken JSON", '{"files": ["src/a.ts"'],
    ["files that are not a list", '{"files": "src/a.ts"}'],
    ["a list of things that are not text", '{"files": [1, null, {"path": "src/a.ts"}]}'],
    ["nothing", ""],
  ])("returns null for %s, so every file is shown instead of none", (_what, reply) => {
    expect(parseTriageReply(reply, OFFERED)).toBeNull();
  });

  it("only considers the files that were shown to the model", () => {
    const many = Array.from({ length: MAX_TRIAGE_FILES + 5 }, (_, i) => `src/f${i}.ts`);
    expect(parseTriageReply(JSON.stringify({ files: [many[MAX_TRIAGE_FILES + 1]] }), many)).toBeNull();
    expect(parseTriageReply(JSON.stringify({ files: [many[MAX_TRIAGE_FILES - 1]] }), many)).toEqual([many[MAX_TRIAGE_FILES - 1]]);
  });
});

describe("buildTriagePrompt", () => {
  it("holds the errors and the file names, and asks for the JSON shape parseTriageReply reads", () => {
    const prompt = buildTriagePrompt("src/a.ts(1,1): error TS2304: Cannot find name 'foo'.", OFFERED);

    expect(prompt).toContain("Cannot find name 'foo'");
    for (const file of OFFERED) expect(prompt).toContain(`- ${file}`);
    expect(prompt).toContain('{"files": [');
  });

  it("shortens very long errors and a very long list of files", () => {
    const many = Array.from({ length: MAX_TRIAGE_FILES + 20 }, (_, i) => `src/f${i}.ts`);

    const prompt = buildTriagePrompt("x".repeat(100_000), many);

    expect(prompt).toContain("characters of log output omitted");
    expect(prompt.length).toBeLessThan(15_000);
    expect(prompt).toContain(`- ${many[MAX_TRIAGE_FILES - 1]}`);
    expect(prompt).not.toContain(`- ${many[MAX_TRIAGE_FILES]}`);
  });
});

describe("listContextFiles and onlyFiles", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-triage-test-"));
    fs.mkdirSync(path.join(dir, "src"));
    for (const name of ["a", "b", "c"]) fs.writeFileSync(path.join(dir, "src", `${name}.ts`), `export const ${name} = "CONTENT_OF_${name.toUpperCase()}";\n`);
    fs.writeFileSync(path.join(dir, ".env"), "SECRET_TOKEN=hunter2\n");
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const errors = "src/a.ts(1,1): error TS1\nsrc/b.ts(2,2): error TS2\nsrc/c.ts(3,3): error TS3\nsee .env for the setting";

  it("lists the files the prompt would show, with / separators", () => {
    expect(listContextFiles(errors, dir)).toEqual(["src/a.ts", "src/b.ts", "src/c.ts"]);
  });

  it("never lists a secret file the errors name", () => {
    expect(listContextFiles(errors, dir)).not.toContain(".env");
  });

  it("never lists a file the project's rules keep from the model", () => {
    fs.writeFileSync(path.join(dir, "deploy.key"), "-----BEGIN PRIVATE KEY-----\n");
    const rules = createProtectedPathRules();

    expect(listContextFiles("src/a.ts deploy.key", dir, rules)).toEqual(["src/a.ts"]);
  });

  it("lists the same files the prompt shows, in the same order", () => {
    const prompt = buildAnalysisPrompt(errors, dir);
    const shown = [...prompt.matchAll(/--- File: (\S+) ---/g)].map((match) => match[1].replace(/\\/g, "/"));
    expect(shown).toEqual(listContextFiles(errors, dir));
  });

  it("lists every such file even when they would not all fit in the prompt", () => {
    fs.writeFileSync(path.join(dir, "src", "a.ts"), "a".repeat(19_000));
    fs.writeFileSync(path.join(dir, "src", "b.ts"), "b".repeat(19_000));
    fs.writeFileSync(path.join(dir, "src", "c.ts"), "c".repeat(19_000));
    fs.writeFileSync(path.join(dir, "src", "d.ts"), "d".repeat(19_000));
    const long = "src/a.ts src/b.ts src/c.ts src/d.ts";

    expect(listContextFiles(long, dir)).toHaveLength(4);
  });

  it("shows only the files asked for, and still lists the folder", () => {
    const prompt = buildAnalysisPrompt(errors, dir, { onlyFiles: ["src/b.ts"] });

    expect(prompt).toContain("CONTENT_OF_B");
    expect(prompt).not.toContain("CONTENT_OF_A");
    expect(prompt).not.toContain("CONTENT_OF_C");
    expect(prompt).toContain('--- Directory files in "src": ---');
    expect(prompt).toContain("- a.ts");
  });

  it("shows every file as before when no files are asked for", () => {
    const prompt = buildAnalysisPrompt(errors, dir);

    for (const name of ["A", "B", "C"]) expect(prompt).toContain(`CONTENT_OF_${name}`);
    expect(buildAnalysisPrompt(errors, dir, { onlyFiles: undefined })).toBe(prompt);
  });

  it("cannot be made to show a secret file by asking for it", () => {
    const prompt = buildAnalysisPrompt(errors, dir, { onlyFiles: [".env", "src/a.ts"] });

    expect(prompt).not.toContain("hunter2");
    expect(prompt).toContain("CONTENT_OF_A");
  });

  it("reads the errors the way the prompt does, leaving out earlier failed attempts", () => {
    const withHistory = `${errors}\n\n⚠️ [BugZero System Warning] Your previous patch failed: src/d.ts was not found.`;
    fs.writeFileSync(path.join(dir, "src", "d.ts"), "export const d = 1;\n");

    expect(listContextFiles(withHistory, dir)).toEqual(["src/a.ts", "src/b.ts", "src/c.ts"]);
  });
});
