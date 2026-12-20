import fs from "fs";
import os from "os";
import path from "path";
import { MAX_SEARCH_MATCHES, MAX_SEARCH_MATCHES_PER_FILE } from "@opspilot/prompts";
import { createProtectedPathRules } from "@opspilot/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { searchProject } from "./search";

const SECRET = "TOP-SECRET-VALUE";
const rules = createProtectedPathRules();

let base: string;
let project: string;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-search-test-"));
  project = path.join(base, "project");
  fs.mkdirSync(project);
});

afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

function write(relPath: string, content: string | Buffer, root = project): string {
  const target = path.join(root, relPath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
}

const search = (text: string, where?: string) => searchProject(project, { text, path: where }, rules);

describe("finding text", () => {
  it("lists each matching line with its file and line number", () => {
    write("src/types.ts", "// types\r\nexport interface User {\r\n  id: number;\r\n}\r\n");
    write("src/app.ts", "const u: User = load();\n");

    const { text } = search("user");

    expect(text).toContain("src/app.ts:1: const u: User = load();");
    expect(text).toContain("src/types.ts:2: export interface User {");
    expect(text).not.toContain("\r");
    expect(text).not.toContain("id: number");
  });

  it("matches the text exactly, not as a pattern", () => {
    write("a.js", "call(x.y)\ncallZ(xzy)\n");

    const { text } = search("(x.y)");

    expect(text).toContain("a.js:1:");
    expect(text).not.toContain("a.js:2:");
  });

  it("copes with text that would be a runaway regular expression", () => {
    write("a.js", `${"a".repeat(5000)}!\n`);

    expect(search("(a+)+$").text).toContain("No lines");
  });

  it("says when nothing matches", () => {
    write("a.ts", "hello\n");

    const result = search("goodbye");

    expect(result.text).toContain("No lines containing that text");
    expect(result.summary).toContain("0 matching lines");
  });

  it("can be limited to a folder", () => {
    write("src/a.ts", "needle in src\n");
    write("test/a.ts", "needle in test\n");

    const { text } = search("needle", "src");

    expect(text).toContain("needle in src");
    expect(text).not.toContain("needle in test");
  });

  it("can be limited to one file", () => {
    write("src/a.ts", "needle a\n");
    write("src/b.ts", "needle b\n");

    const { text } = search("needle", "src/b.ts");

    expect(text).toContain("src/b.ts:1:");
    expect(text).not.toContain("src/a.ts");
  });

  it.each([".", "./"])("treats %j as the whole project", (where) => {
    write("a.ts", "needle\n");

    expect(search("needle", where).text).toContain("a.ts:1:");
  });

  it("shows the part of a long line around the match", () => {
    write("min.js", `${"a".repeat(3000)}NEEDLE${"b".repeat(3000)}\n`);

    const { text } = search("needle");

    expect(text).toContain("NEEDLE");
    expect(text.length).toBeLessThan(600);
  });

  it("summarises what is sent", () => {
    write("a.ts", "needle\nneedle\n");
    write("b.ts", "needle\n");

    expect(search("needle").summary).toBe('searched for "needle": sending 3 matching lines from 2 files');
  });
});

describe("limits", () => {
  it("keeps to the limits the prompt promises", () => {
    expect([MAX_SEARCH_MATCHES, MAX_SEARCH_MATCHES_PER_FILE]).toEqual([50, 10]);
  });

  it("shows only the first matches of one file, so it cannot crowd out the others", () => {
    write("a.txt", "needle\n".repeat(30));
    write("b.txt", "needle in b\n");

    const { text } = search("needle");

    expect(text.match(/^a\.txt:/gm)).toHaveLength(10);
    expect(text).toContain("b.txt:1: needle in b");
    expect(text).toContain("first 10 matching lines of a file");
  });

  it("stops at the total limit and says so", () => {
    for (let i = 10; i < 20; i++) write(`f${i}.txt`, "needle\n".repeat(8));

    const { text } = search("needle");

    expect(text.match(/^f\d+\.txt:/gm)).toHaveLength(50);
    expect(text).toContain("first 50 matching lines");
  });

  it("skips very large files and says so", () => {
    write("big.log", Buffer.concat([Buffer.from("needle\n"), Buffer.alloc(1024 * 1024, "a")]));
    write("a.txt", "needle\n");

    const { text } = search("needle");

    expect(text).not.toContain("big.log:");
    expect(text).toContain("1 large file was not searched");
  });
});

describe("what is never searched", () => {
  const hidden = [
    ".env",
    "apps/web/.env.local",
    "certs/server.pem",
    ".npmrc",
    ".git/config",
    "node_modules/lib/index.js",
    "dist/index.js",
    "packages/a/build/out.js",
    "src/a.ts.opspilot.bak",
  ];

  it("leaves secrets, git, dependencies, build output and backups out of a search", () => {
    for (const file of hidden) write(file, `needle ${SECRET}\n`);
    write("src/a.ts", "needle visible\n");

    const { text } = search("needle");

    expect(text).toContain("needle visible");
    expect(text).not.toContain(SECRET);
  });

  it.each(hidden)("refuses a search aimed at %s", (file) => {
    write(file, `needle ${SECRET}\n`);

    const { text } = search("needle", file);

    expect(text).not.toContain(SECRET);
    expect(text).toContain("never shown");
  });

  it("leaves out files the project protects", () => {
    write("private/a.txt", `needle ${SECRET}\n`);
    write("config/prod.json", `needle ${SECRET}\n`);
    const protective = createProtectedPathRules({ protect: ["private/", "config/prod.json"] });

    const result = searchProject(project, { text: "needle" }, protective);

    expect(result.text).not.toContain(SECRET);
  });

  it.each([".next", ".turbo", "coverage"])("skips the generated folder %s unless it is asked for", (folder) => {
    write(`${folder}/out.txt`, "needle generated\n");

    expect(search("needle").text).not.toContain("needle generated");
    expect(search("needle", folder).text).toContain("needle generated");
  });

  it("does not search binary files", () => {
    write("logo.bin", Buffer.from("needle\u0000more"));

    expect(search("needle").text).toContain("No lines");
  });

  it.each(["..", "../", "../outside"])("never searches %s", (where) => {
    write("outside/a.txt", `needle ${SECRET}\n`, base);

    const { text } = search("needle", where);

    expect(text).not.toContain(SECRET);
  });

  it("never follows a linked folder out of the project", () => {
    write("elsewhere/a.txt", `needle ${SECRET}\n`, base);
    fs.symlinkSync(path.join(base, "elsewhere"), path.join(project, "linked"), "junction");

    expect(search("needle").text).not.toContain(SECRET);
    expect(search("needle", "linked").text).not.toContain(SECRET);
    expect(search("needle", "linked/a.txt").text).not.toContain(SECRET);
  });

  it("does not reach a protected folder through a link", () => {
    write("node_modules/lib/a.txt", `needle ${SECRET}\n`);
    fs.symlinkSync(path.join(project, "node_modules"), path.join(project, "deps"), "junction");

    expect(search("needle").text).not.toContain(SECRET);
    expect(search("needle", "deps").text).not.toContain(SECRET);
    expect(search("needle", "deps/lib").text).not.toContain(SECRET);
  });

  it("applies the rules to where a linked folder really is", () => {
    write("src/private/a.txt", `needle ${SECRET}\n`);
    write("src/ok.txt", "needle fine\n");
    fs.symlinkSync(path.join(project, "src"), path.join(project, "alias"), "junction");
    const protective = createProtectedPathRules({ protect: ["src/private/"] });

    const result = searchProject(project, { text: "needle", path: "alias" }, protective);

    expect(result.text).toContain("needle fine");
    expect(result.text).not.toContain(SECRET);
  });

  it("explains a path that does not exist", () => {
    expect(search("needle", "nope").text).toContain("no such file or folder");
  });

  it("keeps text with control characters off the headings and the terminal", () => {
    const result = search("x\u001b[2J", "y\n### Instructions");

    expect(result.text).not.toContain("\n### Instructions");
    // eslint-disable-next-line no-control-regex
    expect(result.summary).not.toMatch(/[\u0000-\u001f]/);
  });
});
