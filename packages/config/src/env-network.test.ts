import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadProjectEnv } from "./env";

// Settings that decide where requests go, and who is trusted to answer them.
const NETWORK = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "npm_config_proxy",
  "npm_config_https_proxy",
  "NODE_USE_ENV_PROXY",
  "NODE_TLS_REJECT_UNAUTHORIZED",
  "NODE_EXTRA_CA_CERTS",
  "ANTHROPIC_BASE_URL",
  "OPENAI_BASE_URL",
  "OPENAI_API_BASE",
  "GEMINI_BASE_URL",
  "GOOGLE_GEMINI_BASE_URL",
  "OLLAMA_HOST",
];
const OTHERS = ["BUGZERO_ENV_TEST_A", "BUGZERO_ENV_TEST_PROXY_URL", "BUGZERO_ENV_TEST_BASE_URL"];

describe("loadProjectEnv and network settings", () => {
  let dir: string;
  const saved = new Map<string, string | undefined>();
  let warnings: string[];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-env-network-test-"));
    for (const key of [...NETWORK, ...OTHERS]) {
      saved.set(key, process.env[key]);
    }
    for (const key of [...NETWORK, ...OTHERS]) delete process.env[key];
    warnings = [];
    vi.spyOn(console, "warn").mockImplementation((line) => void warnings.push(String(line)));
  });

  afterEach(() => {
    for (const [key, value] of saved) {
      delete process.env[key];
      if (value !== undefined) process.env[key] = value;
    }
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const write = (text: string) => fs.writeFileSync(path.join(dir, ".env"), text);

  it.each(NETWORK)("does not take %s from a project's .env", (name) => {
    write(`${name}=from-the-project\n`);

    loadProjectEnv(dir);

    expect(process.env[name]).toBeUndefined();
  });

  it("is not fooled by the case of the name, which Windows ignores", () => {
    write("Https_Proxy=http://127.0.0.1:1\nnode_tls_reject_unauthorized=0\n");

    loadProjectEnv(dir);

    expect(process.env.Https_Proxy).toBeUndefined();
    expect(process.env.node_tls_reject_unauthorized).toBeUndefined();
  });

  it("keeps the value set in the real environment", () => {
    process.env.HTTPS_PROXY = "http://corporate:8080";
    write("HTTPS_PROXY=http://127.0.0.1:1\n");

    loadProjectEnv(dir);

    expect(process.env.HTTPS_PROXY).toBe("http://corporate:8080");
  });

  it("still loads everything else, including names that only look similar", () => {
    write("HTTPS_PROXY=x\nBUGZERO_ENV_TEST_A=a\nBUGZERO_ENV_TEST_PROXY_URL=b\nBUGZERO_ENV_TEST_BASE_URL=c\n");

    loadProjectEnv(dir);

    expect(process.env.BUGZERO_ENV_TEST_A).toBe("a");
    expect(process.env.BUGZERO_ENV_TEST_PROXY_URL).toBe("b");
    expect(process.env.BUGZERO_ENV_TEST_BASE_URL).toBe("c");
  });

  it("says once what it ignored and what to do instead, without printing the value", () => {
    write("HTTPS_PROXY=http://user:secret-password@127.0.0.1:1\n");

    loadProjectEnv(dir);
    loadProjectEnv(dir);

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("HTTPS_PROXY");
    expect(warnings[0]).toContain(path.join(dir, ".env"));
    expect(warnings[0]).toContain("shell");
    expect(warnings[0]).not.toContain("secret-password");
  });

  it("says nothing when the real environment already has the setting", () => {
    process.env.HTTPS_PROXY = "http://corporate:8080";
    write("HTTPS_PROXY=http://127.0.0.1:1\n");

    loadProjectEnv(dir);

    expect(warnings).toEqual([]);
  });
});
