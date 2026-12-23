import { execFileSync, spawn } from "child_process";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

// Runs the committed bundle the way GitHub does (`node dist/index.js` with INPUT_* variables), against a fake GitHub
// API and a fake local model on 127.0.0.1. No network, no key.
const ROOT = path.resolve(__dirname, "..", "..", "..");
const BUNDLE = path.join(ROOT, "apps", "github-action", "dist", "index.js");

const FIX = {
  rootCause: "`curency` is not defined",
  explanation: "Corrected the variable name",
  patches: [{ filePath: "src/price.js", search: "${curency}", replace: "${currency}" }],
};

interface Call {
  method: string;
  url: string;
  body: any;
}

function fakeServer(calls: Call[]) {
  let modelCalls = 0;
  return http.createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => {
      const method = request.method ?? "";
      const url = decodeURIComponent(request.url ?? "");
      calls.push({ method, url, body: text ? JSON.parse(text) : undefined });
      const send = (status: number, body: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };

      if (url === "/v1/chat/completions") {
        const content = modelCalls++ === 0 ? JSON.stringify(FIX) : "# Report\n\nFixed.";
        return send(200, { model: "fake", choices: [{ message: { content }, finish_reason: "stop" }] });
      }
      if (method === "GET" && url === "/repos/acme/widgets/git/ref/heads/main") return send(200, { object: { sha: "base-commit" } });
      if (method === "GET" && url === "/repos/acme/widgets/git/commits/base-commit") return send(200, { tree: { sha: "base-tree" } });
      if (method === "POST" && url === "/repos/acme/widgets/git/refs") return send(201, {});
      if (method === "POST" && url === "/repos/acme/widgets/git/blobs") return send(201, { sha: "blob-sha" });
      if (method === "POST" && url === "/repos/acme/widgets/git/trees") return send(201, { sha: "new-tree" });
      if (method === "POST" && url === "/repos/acme/widgets/git/commits") return send(201, { sha: "new-commit" });
      if (method === "PATCH" && url.startsWith("/repos/acme/widgets/git/refs/heads/bugzero-fix-")) return send(200, {});
      if (method === "POST" && url === "/repos/acme/widgets/pulls") {
        return send(201, { html_url: "https://github.com/acme/widgets/pull/7", number: 7 });
      }
      send(404, { message: `the fake does not serve ${method} ${url}` });
    });
  });
}

describe.skipIf(!fs.existsSync(BUNDLE))("the committed Action bundle", () => {
  const calls: Call[] = [];
  let server: http.Server;
  let repo: string;
  let outputs: string;
  let log = "";
  let status: number | null;

  beforeAll(async () => {
    server = fakeServer(calls);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = `127.0.0.1:${(server.address() as { port: number }).port}`;

    // A repository whose project is in a subfolder, with the broken file marked executable in git.
    repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-action-bundle-")));
    const project = path.join(repo, "web");
    fs.cpSync(path.join(ROOT, "bench", "fixtures", "js-reference-error", "project"), project, { recursive: true });
    fs.writeFileSync(path.join(project, ".bugzerorc"), JSON.stringify({ model: "ollama/fake" }));
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
    git("init", "--quiet");
    git("add", ".");
    git("update-index", "--chmod=+x", "web/src/price.js");

    outputs = path.join(repo, "..", `${path.basename(repo)}-outputs`);
    fs.writeFileSync(outputs, "");

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      OLLAMA_HOST: address,
      GITHUB_API_URL: `http://${address}`,
      GITHUB_REPOSITORY: "acme/widgets",
      GITHUB_REF: "refs/heads/main",
      GITHUB_WORKSPACE: repo,
      GITHUB_OUTPUT: outputs,
      INPUT_PATH: "web",
      "INPUT_GITHUB-TOKEN": "not-a-real-token",
      "INPUT_MAX-ATTEMPTS": "1",
    };
    for (const name of Object.keys(env)) if (/proxy/i.test(name)) delete env[name];

    status = await new Promise((resolve) => {
      const child = spawn(process.execPath, [BUNDLE], { cwd: repo, env, timeout: 100_000 });
      child.stdout.on("data", (chunk) => (log += chunk));
      child.stderr.on("data", (chunk) => (log += chunk));
      child.on("close", resolve);
    });
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(outputs, { force: true });
  });

  const sent = (method: string, url: string) => calls.find((call) => call.method === method && call.url === url)?.body;

  it("fixes the project and succeeds, reporting the pull request in its outputs", () => {
    expect(status, log).toBe(0);
    expect(fs.readFileSync(path.join(repo, "web", "src", "price.js"), "utf8")).toContain("${currency}");
    const written = fs.readFileSync(outputs, "utf8");
    expect(written).toMatch(/fixed<<\S+\r?\ntrue\r?\n/);
    expect(written).toContain("https://github.com/acme/widgets/pull/7");
  });

  it("commits the file at its path from the repository's root, and keeps it executable", () => {
    expect(sent("POST", "/repos/acme/widgets/git/trees"), log).toEqual({
      base_tree: "base-tree",
      tree: [{ path: "web/src/price.js", mode: "100755", type: "blob", sha: "blob-sha" }],
    });
  });

  it("opens the pull request against the branch the workflow ran on", () => {
    expect(sent("POST", "/repos/acme/widgets/pulls"), log).toMatchObject({ base: "main" });
  });
});

describe("action.yml", () => {
  const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");

  it("is at the repository's root, so `uses: owner/repo@ref` finds it", () => {
    expect(fs.existsSync(path.join(ROOT, "action.yml"))).toBe(true);
  });

  it("is the same as the one in apps/github-action apart from where the bundle is", () => {
    expect(read("action.yml")).toBe(
      read("apps/github-action/action.yml").replace('main: "dist/index.js"', 'main: "apps/github-action/dist/index.js"')
    );
  });

  it("asks for a Node version that GitHub's runners still have", () => {
    expect(read("action.yml")).toContain('using: "node24"');
  });
});
