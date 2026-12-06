import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI with no API key. A stand-in for the build tool keeps them free of any real
// Java, Maven or Gradle.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero in a Java project", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-java-test-"));
    write("pom.xml", "<project></project>\n");
    write("src/main/java/App.java", "class App {\n    void run() {\n        greet();\n    }\n}\n");
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(name: string, content: string) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }

  function bugzero(...args: string[]) {
    const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: "" };
    const result = spawnSync(process.execPath, [CLI, ...args, "--path", dir], { encoding: "utf8", env, timeout: 60_000 });
    return { stdout: result.stdout, stderr: result.stderr, status: result.status };
  }

  const fakeCompile = `node -e "console.error('src/main/java/App.java:3: error: cannot find symbol'); console.error('  symbol:   method greet()'); process.exit(1)"`;
  const configure = () => write(".bugzerorc", JSON.stringify({ commands: { build: fakeCompile, test: false } }));

  it("is reported as java, with no package manager", () => {
    configure();

    const json = JSON.parse(bugzero("hunt", "--no-ai-report", "--json").stdout);

    expect(json.framework).toBe("java");
    expect(json.packageManager).toBe("none");
    expect(json.steps.build.status).toBe("failed");
  });

  it("rescue counts the compiler error and shows the model the file it names", () => {
    configure();

    const result = bugzero("rescue", "--print-prompt");

    expect(result.status).toBe(0);
    expect(result.stderr).toContain("Detected 1 error(s) (type: java)");
    expect(result.stdout).toContain("greet();");
  });
});
