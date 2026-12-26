import fs from "fs";
import os from "os";
import path from "path";
import { createProtectedPathRules } from "@bugzero/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildAnalysisPrompt, listContextFiles, truncateLogs } from "./analyze-build";
import { FILE_REQUEST_EXAMPLE, SEARCH_REQUEST_EXAMPLE } from "./tool-instructions";

describe("truncateLogs", () => {
  it("returns short logs unchanged", () => {
    expect(truncateLogs("small log")).toBe("small log");
  });

  it("keeps the start and end of long logs and drops the middle", () => {
    const logs = "a".repeat(100) + "b".repeat(100);
    const result = truncateLogs(logs, 50);

    expect(result.startsWith("a".repeat(30))).toBe(true);
    expect(result.endsWith("b".repeat(20))).toBe(true);
    expect(result).toContain("150 characters of log output omitted");
  });

  it("keeps the result close to the limit regardless of input size", () => {
    const result = truncateLogs("x".repeat(500_000));
    expect(result.length).toBeLessThan(21_000);
  });
});

describe("buildAnalysisPrompt", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-prompt-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("includes the error output and the expected JSON shape", () => {
    const prompt = buildAnalysisPrompt("error TS2304: Cannot find name 'foo'.", tmpDir);

    expect(prompt).toContain("Cannot find name 'foo'");
    expect(prompt).toContain('"patches"');
  });

  it("truncates enormous error output so the prompt stays bounded", () => {
    const prompt = buildAnalysisPrompt("x".repeat(200_000), tmpDir);

    expect(prompt).toContain("characters of log output omitted");
    expect(prompt.length).toBeLessThan(30_000);
  });

  it("truncates very large source files included as context", () => {
    fs.mkdirSync(path.join(tmpDir, "src"));
    fs.writeFileSync(path.join(tmpDir, "src", "big.ts"), "a".repeat(50_000) + "TAIL_MARKER", "utf-8");

    const prompt = buildAnalysisPrompt("src/big.ts(1,1): error TS2304: Cannot find name 'foo'.", tmpDir);

    expect(prompt).toMatch(/--- File: src[\\/]big\.ts ---/);
    expect(prompt).toContain("file truncated");
    expect(prompt).not.toContain("TAIL_MARKER");
  });

  describe("secret files", () => {
    const SECRET = "sk-live-VERY-SECRET-VALUE";

    function writeAt(relPath: string, content: string) {
      const full = path.join(tmpDir, relPath);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, "utf-8");
      return full;
    }

    it("does not send a .env file that the logs mention by name", () => {
      writeAt(".env", `API_KEY=${SECRET}`);

      const prompt = buildAnalysisPrompt(`Error: could not load "./.env"`, tmpDir);

      expect(prompt).not.toContain(SECRET);
    });

    it("does not send a nested .env.local file", () => {
      writeAt("apps/web/.env.local", `API_KEY=${SECRET}`);

      const prompt = buildAnalysisPrompt(`failed reading "apps/web/.env.local"`, tmpDir);

      expect(prompt).not.toContain(SECRET);
    });

    it("does not send a key file given by absolute path", () => {
      const key = writeAt("certs/server.pem", `-----BEGIN PRIVATE KEY-----\n${SECRET}\n-----END PRIVATE KEY-----`);

      const prompt = buildAnalysisPrompt(`TLS error: cannot use "${key}"`, tmpDir);

      expect(prompt).not.toContain(SECRET);
    });

    it("does not read a secret file that sits in a directory listed from the logs", () => {
      writeAt("config/.env.json", `{ "token": "${SECRET}" }`);
      writeAt("config/settings.json", `{ "theme": "dark-mode-setting" }`);

      const prompt = buildAnalysisPrompt(`bad config in "./config"`, tmpDir);

      expect(prompt).toContain("dark-mode-setting"); // ordinary files in the folder are still shown
      expect(prompt).not.toContain(SECRET);
    });

    it("does not send an .npmrc file, which can hold registry tokens", () => {
      writeAt(".npmrc", `//registry.npmjs.org/:_authToken=${SECRET}`);

      const prompt = buildAnalysisPrompt(`npm ERR! invalid config in "./.npmrc"`, tmpDir);

      expect(prompt).not.toContain(SECRET);
    });

    it("still sends ordinary source files", () => {
      writeAt("src/index.ts", "export const visible = 'ordinary-file-content';");

      const prompt = buildAnalysisPrompt("src/index.ts(1,1): error TS2304", tmpDir);

      expect(prompt).toContain("ordinary-file-content");
    });

    it("sends a secret file only when the project allows it", () => {
      writeAt(".env.example", "PUBLIC_EXAMPLE_VALUE=1");

      const withDefaults = buildAnalysisPrompt(`error in ".env.example"`, tmpDir);
      const allowed = buildAnalysisPrompt(`error in ".env.example"`, tmpDir, {
        rules: createProtectedPathRules({ allow: [".env.example"] }),
      });

      expect(withDefaults).not.toContain("PUBLIC_EXAMPLE_VALUE");
      expect(allowed).toContain("PUBLIC_EXAMPLE_VALUE");
    });

    it("tells the model which files it cannot change, so it does not waste an attempt", () => {
      const prompt = buildAnalysisPrompt("error TS2304", tmpDir);

      expect(prompt).toMatch(/\.env/);
      expect(prompt).toMatch(/lockfile/i);
      expect(prompt).toMatch(/rejected/i);
    });
  });

  it("tells the model that it cannot change BugZero's settings file", () => {
    expect(buildAnalysisPrompt("error TS2304", tmpDir)).toContain(".bugzerorc");
  });

  describe("staying inside the project", () => {
    let outsideDir: string;

    beforeEach(() => {
      outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-prompt-outside-test-"));
      fs.writeFileSync(path.join(outsideDir, "secret.txt"), "SUPER-SECRET-TOKEN-12345");
    });

    afterEach(() => {
      fs.rmSync(outsideDir, { recursive: true, force: true });
    });

    it("does not send a file from outside the project, even if the logs mention it", () => {
      const logs = `error in index.ts\nsee also "${path.join(outsideDir, "secret.txt")}" for details`;

      const prompt = buildAnalysisPrompt(logs, tmpDir);

      expect(prompt).not.toContain("SUPER-SECRET-TOKEN-12345");
    });

    it("does not list or read a directory outside the project that the logs mention", () => {
      const prompt = buildAnalysisPrompt(`failed while reading "${outsideDir}"`, tmpDir);

      expect(prompt).not.toContain("SUPER-SECRET-TOKEN-12345");
      expect(prompt).not.toContain("secret.txt");
    });

    it("does not follow a symlinked directory out of the project", (ctx) => {
      try {
        fs.symlinkSync(outsideDir, path.join(tmpDir, "link"), process.platform === "win32" ? "junction" : "dir");
      } catch {
        ctx.skip();
      }

      // A source-file extension, so the path finder actually picks this up from the log.
      fs.writeFileSync(path.join(outsideDir, "secret.ts"), "export const TOKEN = 'SUPER-SECRET-TOKEN-12345';");

      const prompt = buildAnalysisPrompt(`error in link/secret.ts`, tmpDir);

      expect(prompt).not.toContain("SUPER-SECRET-TOKEN-12345");
    });

    it("still includes a project file that the logs reference by absolute path", () => {
      fs.writeFileSync(path.join(tmpDir, "inside.ts"), "export const INSIDE_MARKER = 1;");

      const prompt = buildAnalysisPrompt(`error in ${path.join(tmpDir, "inside.ts")}`, tmpDir);

      expect(prompt).toContain("INSIDE_MARKER");
    });
  });

  describe("files of any language that the errors name", () => {
    const write = (relPath: string, content: string | Buffer) => {
      const full = path.join(tmpDir, relPath);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    };

    it.each([
      ["app/main.py", 'File "app/main.py", line 3, in <module>'],
      ["cmd/server.go", "cmd/server.go:12:5: undefined: handler"],
      ["src/lib.rs", "error[E0425]: cannot find value `x` in src/lib.rs:4:9"],
      ["src/Main.java", "src/Main.java:7: error: ';' expected"],
      ["Makefile.mk", "Makefile.mk:2: *** missing separator"],
    ])("shows %s", (file, log) => {
      write(file, "LANGUAGE_FILE_CONTENT");

      expect(buildAnalysisPrompt(log, tmpDir)).toContain("LANGUAGE_FILE_CONTENT");
    });

    it("does not show a file that is not text", () => {
      write("data/blob.dat", Buffer.from("BINARY_CONTENT\u0000\u0001"));

      expect(buildAnalysisPrompt("failed reading data/blob.dat", tmpDir)).not.toContain("BINARY_CONTENT");
    });

    it.each([
      [".github/workflows/ci.yml", "PROTECTED_CI_CONTENT", "job failed in .github/workflows/ci.yml"],
      ["pnpm-lock.yaml", "PROTECTED_LOCK_CONTENT", "bad entry in pnpm-lock.yaml"],
      ["certs/server.crt.pem", "SECRET_PEM_CONTENT", "cannot use certs/server.crt.pem"],
      ["app/settings.local.env", "PROTECTED_ENV_CONTENT", "bad line in app/settings.local.env"],
      ["packages/app/dist/out.map", "BUILD_OUTPUT_CONTENT", "see packages/app/dist/out.map"],
    ])("does not show %s, which is protected or build output", (file, content, log) => {
      write(file, content);

      expect(buildAnalysisPrompt(log, tmpDir, { rules: createProtectedPathRules({ protect: ["app/*.env"] }) })).not.toContain(content);
    });

    it("leaves files of the old kinds as they were, including ones the project protects", () => {
      write("config/prod.json", "PROTECTED_JSON_CONTENT");

      const prompt = buildAnalysisPrompt("bad value in config/prod.json", tmpDir, {
        rules: createProtectedPathRules({ protect: ["config/prod.json"] }),
      });

      expect(prompt).toContain("PROTECTED_JSON_CONTENT");
    });

    it("does not read a file from outside the project", () => {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-prompt-lang-outside-"));
      fs.writeFileSync(path.join(outside, "secret.py"), "OUTSIDE_PY_CONTENT");

      const prompt = buildAnalysisPrompt(`File "${path.join(outside, "secret.py")}", line 1`, tmpDir);
      fs.rmSync(outside, { recursive: true, force: true });

      expect(prompt).not.toContain("OUTSIDE_PY_CONTENT");
    });
  });

  describe("build output and git internals below the top folder", () => {
    const write = (file: string, content: string) => {
      const full = path.join(tmpDir, file);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    };

    it.each([
      "packages/a/dist/index.js",
      "packages/a/build/main.ts",
      "packages/a/build/assets/site.css",
      "src/Dist/page.html",
      "vendor/lib/.git/info.json",
    ])("does not show %s when an error names it", (file) => {
      write(file, "OUTPUT_CONTENT");

      expect(buildAnalysisPrompt(`Error in ${file}:1:1`, tmpDir)).not.toContain("OUTPUT_CONTENT");
      expect(listContextFiles(`Error in ${file}:1:1`, tmpDir)).toEqual([]);
    });

    it("does not show the files of a nested output folder that an error names", () => {
      write("packages/a/dist/index.js", "OUTPUT_CONTENT");

      expect(buildAnalysisPrompt("Cannot load './packages/a/dist'", tmpDir)).not.toContain("OUTPUT_CONTENT");
    });

    it("does not reach nested output through a link", () => {
      write("packages/a/dist/index.js", "OUTPUT_CONTENT");
      fs.symlinkSync(path.join(tmpDir, "packages", "a", "dist"), path.join(tmpDir, "shortcut"), "junction");

      expect(buildAnalysisPrompt("Error in shortcut/index.js:1:1", tmpDir)).not.toContain("OUTPUT_CONTENT");
    });

    it("shows a source folder named build once the project allows it", () => {
      write("src/build/plan.ts", "SOURCE_CONTENT");
      const rules = createProtectedPathRules({ allow: ["src/build/"] });

      expect(buildAnalysisPrompt("Error in src/build/plan.ts:1:1", tmpDir, { rules })).toContain("SOURCE_CONTENT");
    });

    it.each(["src/build.ts", "src/distance.ts", "src/rebuild/plan.ts", "packages/a/dist-types/plan.ts"])(
      "still shows %s, which only looks similar",
      (file) => {
        write(file, "SOURCE_CONTENT");

        expect(buildAnalysisPrompt(`Error in ${file}:1:1`, tmpDir)).toContain("SOURCE_CONTENT");
      }
    );
  });

  describe("names at the top of the project that only start like build or dist", () => {
    const write = (file: string, content: string) => {
      const full = path.join(tmpDir, file);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    };

    it.each(["build.ts", "distance.ts", "build.config.js", "builder/plan.ts", "distribution/plan.ts", "dist-types/plan.ts"])(
      "shows %s",
      (file) => {
        write(file, "SOURCE_CONTENT");

        expect(buildAnalysisPrompt(`Error in ${file}:1:1`, tmpDir)).toContain("SOURCE_CONTENT");
        expect(listContextFiles(`Error in ${file}:1:1`, tmpDir)).toEqual([file]);
      }
    );

    it.each(["dist/index.js", "build/main.ts", ".github/scripts/release.js", ".gitconfig.d/settings.json"])(
      "still does not show %s",
      (file) => {
        write(file, "HELD_BACK_CONTENT");

        expect(buildAnalysisPrompt(`Error in ${file}:1:1`, tmpDir)).not.toContain("HELD_BACK_CONTENT");
      }
    );

    it("still does not show a top-level dist folder that the project allows, as before", () => {
      write("dist/index.js", "HELD_BACK_CONTENT");
      const rules = createProtectedPathRules({ allow: ["dist/"] });

      expect(buildAnalysisPrompt("Error in dist/index.js:1:1", tmpDir, { rules })).not.toContain("HELD_BACK_CONTENT");
    });
  });

  describe("tools for looking further", () => {
    it.each([undefined, 0])("are not offered when the number of requests is %s", (toolRequests) => {
      const prompt = buildAnalysisPrompt("error TS2304", tmpDir, { toolRequests });

      expect(prompt).toBe(buildAnalysisPrompt("error TS2304", tmpDir));
      expect(prompt).not.toContain("read_file");
      expect(prompt).not.toContain('"tool"');
    });

    it("add only the instructions, with the limits, when requests are allowed", () => {
      const without = buildAnalysisPrompt("error TS2304", tmpDir);
      const prompt = buildAnalysisPrompt("error TS2304", tmpDir, { toolRequests: 4 });

      expect(prompt.startsWith(without)).toBe(true);
      expect(prompt).toContain(FILE_REQUEST_EXAMPLE);
      expect(prompt).toContain(SEARCH_REQUEST_EXAMPLE);
      expect(prompt).toContain("up to 4 requests");
      expect(prompt).toContain("at most 5 files");
      expect(prompt).toContain("startLine");
      expect(prompt).toContain("not a pattern or regular expression");
    });

    it("says request, not requests, when only one is allowed", () => {
      expect(buildAnalysisPrompt("error", tmpDir, { toolRequests: 1 })).toContain("up to 1 request in");
    });
  });

  it("keeps earlier failed patch attempts in a separate history section", () => {
    const logs =
      "error TS2304: Cannot find name 'foo'.\n\n⚠️ [BugZero System Warning] Your previous patch suggestion failed:\n- File not found";

    const prompt = buildAnalysisPrompt(logs, tmpDir);

    expect(prompt).toContain("Previous Failed Attempts");
    expect(prompt).toContain("File not found");
  });
});
