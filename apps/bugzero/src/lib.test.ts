import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hunt, JSON_SCHEMA_VERSION, rescue } from "./lib";
import { schemaProblems } from "./validate-json";

vi.setConfig({ testTimeout: 60_000 });

// These call the library the way a program would. The checks are commands set in .bugzerorc, so no package manager
// starts, and with no API key and --printPrompt (or nothing failing) no model is contacted.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe("bugzero as a library", () => {
  let dir: string;
  const savedKey = process.env.OPENROUTER_API_KEY;

  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = "";
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-lib-test-"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo" }));
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(path.join(dir, "src", "a.ts"), "export const a = foo;\n");
    fs.writeFileSync(path.join(dir, "ok.js"), "console.log('fine');");
    fs.writeFileSync(path.join(dir, "broken.js"), "console.error(\"src/a.ts(1,18): error TS2304: Cannot find name 'foo'.\"); process.exit(1);");
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = savedKey;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const configure = (commands: unknown) => fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ commands }));
  const passing = () => configure({ build: "node ok.js", lint: false, test: false });
  const failing = () => configure({ build: "node broken.js", lint: false, test: false });

  describe("hunt", () => {
    it("resolves to the --json document for a passing project, and it matches the schema", async () => {
      passing();

      const result = await hunt({ path: dir, aiReport: false });

      expect(result).toMatchObject({
        schemaVersion: JSON_SCHEMA_VERSION,
        command: "hunt",
        success: true,
        path: dir,
        steps: { build: { status: "passed" }, lint: { status: "skipped" }, test: { status: "skipped" } },
      });
      expect(schemaProblems("hunt", result)).toEqual([]);
      expect(result.reportPath).toBe(path.join(dir, "bugzero-report.md"));
      expect(fs.existsSync(result.reportPath)).toBe(true);
    });

    it("asks no AI model unless told to, as the command does", async () => {
      failing();
      const report = () => fs.readFileSync(path.join(dir, "bugzero-report.md"), "utf8");

      await hunt({ path: dir });
      expect(report()).toContain("bugzero hunt --ai-report");
      expect(report()).not.toMatch(/AI call failed/);

      await hunt({ path: dir, aiReport: true });
      expect(report()).toMatch(/AI call failed/);
    });

    it("resolves, not rejects, when a check fails, with its output", async () => {
      failing();

      const result = await hunt({ path: dir, aiReport: false });

      expect(result.success).toBe(false);
      expect(result.steps.build).toEqual({ status: "failed", timedOut: false, output: expect.stringContaining("Cannot find name 'foo'") });
      expect(schemaProblems("hunt", result)).toEqual([]);
    });

    it("prints nothing, and hands the progress lines to log when asked", async () => {
      passing();
      const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
      const lines: string[] = [];
      try {
        await hunt({ path: dir, aiReport: false });
        await hunt({ path: dir, aiReport: false, log: (line) => lines.push(line) });

        expect(out).not.toHaveBeenCalled();
        expect(err).not.toHaveBeenCalled();
      } finally {
        out.mockRestore();
        err.mockRestore();
      }
      expect(lines.join("\n")).toContain("Commands from .bugzerorc");
    });

    it("gives back the same document as the CLI's --json", async () => {
      if (!fs.existsSync(CLI)) return;
      failing();

      const cli = spawnSync(process.execPath, [CLI, "hunt", "--no-ai-report", "--json", "--path", dir], {
        encoding: "utf8",
        env: { ...process.env, OPENROUTER_API_KEY: "" },
        timeout: 60_000,
      });
      const result = await hunt({ path: dir, aiReport: false });

      // The CLI reports the folder as the operating system names it (macOS: /private/var for /var).
      const { path: cliPath, reportPath: cliReport, ...cliRest } = JSON.parse(cli.stdout);
      const { path: libPath, reportPath: libReport, ...libRest } = result;
      expect(libRest).toEqual(cliRest);
      expect(fs.realpathSync.native(libPath)).toBe(fs.realpathSync.native(cliPath));
      expect(path.basename(libReport)).toBe(path.basename(cliReport));
    });

    it("rejects, saying why, and puts the console back, for a folder that is not a project", async () => {
      const empty = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-lib-empty-"));
      const log = console.log;
      try {
        await expect(hunt({ path: empty })).rejects.toThrow();
        expect(console.log).toBe(log);
      } finally {
        fs.rmSync(empty, { recursive: true, force: true });
      }
    });

    it("rejects a bad timeout and an unknown package, before running anything", async () => {
      passing();

      await expect(hunt({ path: dir, timeoutSeconds: -1 })).rejects.toThrow(/timeout/i);
      await expect(hunt({ path: dir, workspace: "nope" })).rejects.toThrow(/workspace/i);
      expect(fs.existsSync(path.join(dir, "bugzero-report.md"))).toBe(false);
    });

    it("rejects a settings file that is not valid JSON, naming it", async () => {
      fs.writeFileSync(path.join(dir, ".bugzerorc"), "{ nope");

      await expect(hunt({ path: dir, aiReport: false })).rejects.toThrow("is not valid JSON");
    });

    it("works on one package of a monorepo, with the root's settings", async () => {
      fs.writeFileSync(path.join(dir, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
      fs.mkdirSync(path.join(dir, "packages", "web"), { recursive: true });
      fs.writeFileSync(path.join(dir, "packages", "web", "package.json"), JSON.stringify({ name: "@acme/web" }));
      fs.writeFileSync(path.join(dir, "packages", "web", "ok.js"), "console.log('web');");
      configure({ build: "node ok.js", lint: false, test: false });

      const result = await hunt({ path: dir, workspace: "@acme/web", aiReport: false });

      expect(result.path).toBe(path.join(dir, "packages", "web"));
      expect(result.success).toBe(true);
      expect(fs.existsSync(path.join(dir, "packages", "web", "bugzero-report.md"))).toBe(true);
    });

    it("refuses two calls at the same time, and lets the first finish", async () => {
      passing();

      const first = hunt({ path: dir, aiReport: false });
      const second = hunt({ path: dir, aiReport: false });

      await expect(second).rejects.toThrow(/already running/);
      await expect(first).resolves.toMatchObject({ success: true });
    });
  });

  describe("rescue", () => {
    it("resolves already-passing for a project with nothing wrong, without contacting a model", async () => {
      passing();

      const result = await rescue({ path: dir });

      expect(result).toMatchObject({ schemaVersion: 1, command: "rescue", outcome: "already-passing", success: true, attempts: 0, model: null });
      expect(schemaProblems("rescue", result)).toEqual([]);
    });

    it("returns the prompt, and sends and writes nothing, with printPrompt", async () => {
      failing();

      const result = await rescue({ path: dir, printPrompt: true });

      expect(result).toMatchObject({ outcome: "prompt-preview", success: true, attempts: 0 });
      expect(result.prompt).toContain("Cannot find name 'foo'");
      expect(result.prompt).toContain("src/a.ts");
      expect(schemaProblems("rescue", result)).toEqual([]);
      expect(fs.existsSync(path.join(dir, "bugzero-report.md"))).toBe(false);
      expect(fs.readFileSync(path.join(dir, "src", "a.ts"), "utf8")).toBe("export const a = foo;\n");
    });

    it("rejects bad options before anything runs", async () => {
      failing();

      await expect(rescue({ path: dir, maxAttempts: 0 })).rejects.toThrow();
      await expect(rescue({ path: dir, patience: -1 })).rejects.toThrow();
      await expect(rescue({ path: dir, maxTokens: -5 })).rejects.toThrow();
      await expect(rescue({ path: dir, maxToolRequests: 99 })).rejects.toThrow();
      await expect(rescue({ path: dir, triageModel: "  " })).rejects.toThrow();
      expect(fs.existsSync(path.join(dir, "bugzero-report.md"))).toBe(false);
    });

    it("hands the progress lines to log", async () => {
      failing();
      const lines: string[] = [];

      await rescue({ path: dir, printPrompt: true, log: (line) => lines.push(line) });

      expect(lines.join("\n")).toContain("Running build: node broken.js");
    });
  });
});
