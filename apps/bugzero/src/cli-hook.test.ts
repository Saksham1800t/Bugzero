import { execFileSync, spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

// These tests run the real built CLI and real git, pushing to a bare repository on disk. The "bugzero" the hook finds
// is a small script that records how it was called, so no checks run and no model is contacted.
const CLI = path.resolve(process.cwd(), "apps/bugzero/dist/index.js");

describe.skipIf(!fs.existsSync(CLI))("bugzero hook", () => {
  let tmp: string;
  let repo: string;
  let remote: string;
  let fakeBin: string;
  let calls: string;

  const run = (cwd: string, ...args: string[]) =>
    spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", timeout: 30_000 });
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

  /** PATH without any folder that holds a real bugzero, so a global install on this machine cannot answer the hook. */
  function pathWithout(extra?: string) {
    const kept = (process.env.PATH ?? "")
      .split(path.delimiter)
      .filter((dir) => dir && !["bugzero", "bugzero.cmd", "bugzero.exe"].some((name) => fs.existsSync(path.join(dir, name))));
    return [...(extra ? [extra] : []), ...kept].join(path.delimiter);
  }

  function push(env: NodeJS.ProcessEnv, ...extra: string[]) {
    return spawnSync("git", ["push", ...extra, "origin", "HEAD:main"], { cwd: repo, encoding: "utf8", env, timeout: 30_000 });
  }

  /** Installs a script named bugzero that records its arguments and exits with `code`. */
  function fakeBugzero(code: number) {
    fs.mkdirSync(fakeBin, { recursive: true });
    const file = path.join(fakeBin, "bugzero");
    fs.writeFileSync(file, `#!/bin/sh\necho "$@" >> "${calls.replace(/\\/g, "/")}"\nexit ${code}\n`);
    fs.chmodSync(file, 0o755);
  }

  beforeEach(() => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-cli-hook-test-")));
    repo = path.join(tmp, "repo");
    remote = path.join(tmp, "remote.git");
    fakeBin = path.join(tmp, "bin");
    calls = path.join(tmp, "calls.txt");
    fs.mkdirSync(repo);
    execFileSync("git", ["init", "-q", "--bare", remote]);
    git(repo, "init", "-q");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "config", "user.name", "Test");
    git(repo, "config", "commit.gpgsign", "false");
    git(repo, "remote", "add", "origin", remote);
    fs.writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "demo" }));
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "first");
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("is shown in the help", () => {
    expect(run(repo, "--help").stdout).toContain("hook");
    const help = run(repo, "hook", "--help").stdout;
    expect(help).toContain("install");
    expect(help).toContain("uninstall");
    expect(run(repo, "hook", "install", "--help").stdout).toContain("--workspace <package>");
  });

  it("installs, and says what it does and how to skip it and remove it", () => {
    const result = run(repo, "hook", "install");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Installed");
    expect(result.stdout).toContain("git push --no-verify");
    expect(result.stdout).toContain("bugzero hook uninstall");
    expect(fs.readFileSync(path.join(repo, ".git", "hooks", "pre-push"), "utf8")).toContain("bugzero hunt --no-ai-report");
  });

  it("says so, and exits 1, outside a git repository", () => {
    const outside = path.join(tmp, "outside");
    fs.mkdirSync(outside);

    const result = run(outside, "hook", "install");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not inside a git repository");
  });

  it("checks the package and the timeout before installing anything", () => {
    fs.writeFileSync(path.join(repo, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
    fs.mkdirSync(path.join(repo, "packages", "web"), { recursive: true });
    fs.writeFileSync(path.join(repo, "packages", "web", "package.json"), JSON.stringify({ name: "@acme/web" }));

    const missing = run(repo, "hook", "install", "--workspace", "nope");
    const slow = run(repo, "hook", "install", "--timeout", "abc");

    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("@acme/web");
    expect(slow.status).toBe(1);
    expect(fs.existsSync(path.join(repo, ".git", "hooks", "pre-push"))).toBe(false);
  });

  it("names the package and the folder, relative to the top of the repository, in the hook", () => {
    fs.writeFileSync(path.join(repo, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
    fs.mkdirSync(path.join(repo, "packages", "web"), { recursive: true });
    fs.writeFileSync(path.join(repo, "packages", "web", "package.json"), JSON.stringify({ name: "@acme/web" }));

    expect(run(repo, "hook", "install", "--workspace", "@acme/web", "--timeout", "90").status).toBe(0);
    const fromRoot = fs.readFileSync(path.join(repo, ".git", "hooks", "pre-push"), "utf8");
    expect(fromRoot).toContain("hunt --no-ai-report --workspace @acme/web --timeout 90 ||");
    expect(run(repo, "hook", "uninstall").status).toBe(0);

    expect(run(path.join(repo, "packages", "web"), "hook", "install").status).toBe(0);
    const fromPackage = fs.readFileSync(path.join(repo, ".git", "hooks", "pre-push"), "utf8");
    expect(fromPackage).toContain("hunt --no-ai-report --path packages/web ||");
  });

  it("uninstalls, and says when there was nothing to remove", () => {
    expect(run(repo, "hook", "uninstall").stdout).toContain("nothing was changed");
    run(repo, "hook", "install");

    const result = run(repo, "hook", "uninstall");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Removed the hook");
    expect(fs.existsSync(path.join(repo, ".git", "hooks", "pre-push"))).toBe(false);
  });

  describe("when git pushes", () => {
    it("lets the push through when the checks pass, and runs them with no model", () => {
      run(repo, "hook", "install");
      fakeBugzero(0);

      const result = push({ ...process.env, PATH: pathWithout(fakeBin) });

      expect(result.status, result.stderr).toBe(0);
      expect(fs.readFileSync(calls, "utf8").trim()).toBe("hunt --no-ai-report");
      expect(git(remote, "rev-parse", "main").trim()).toBe(git(repo, "rev-parse", "HEAD").trim());
    });

    it("stops the push when the checks fail, and says how to skip it once", () => {
      run(repo, "hook", "install");
      fakeBugzero(1);

      const result = push({ ...process.env, PATH: pathWithout(fakeBin) });

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("the push was stopped");
      expect(result.stderr).toContain("--no-verify");
      expect(() => git(remote, "rev-parse", "main")).toThrow();
    });

    it("lets the push through with --no-verify even when the checks fail", () => {
      run(repo, "hook", "install");
      fakeBugzero(1);

      const result = push({ ...process.env, PATH: pathWithout(fakeBin) }, "--no-verify");

      expect(result.status, result.stderr).toBe(0);
      expect(fs.existsSync(calls)).toBe(false);
    });

    it("warns and lets the push through when bugzero is not installed there", () => {
      run(repo, "hook", "install");

      const result = push({ ...process.env, PATH: pathWithout() });

      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr).toContain("bugzero: not installed here");
      expect(git(remote, "rev-parse", "main").trim()).toBe(git(repo, "rev-parse", "HEAD").trim());
    });

    it("uses the project's own node_modules/.bin/bugzero when none is on the PATH", () => {
      run(repo, "hook", "install");
      fakeBugzero(1);
      fs.mkdirSync(path.join(repo, "node_modules", ".bin"), { recursive: true });
      fs.copyFileSync(path.join(fakeBin, "bugzero"), path.join(repo, "node_modules", ".bin", "bugzero"));
      fs.chmodSync(path.join(repo, "node_modules", ".bin", "bugzero"), 0o755);

      const result = push({ ...process.env, PATH: pathWithout() });

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("the push was stopped");
    });

    it("still runs the person's own hook first, and stops on its failure", () => {
      const hook = path.join(repo, ".git", "hooks", "pre-push");
      fs.mkdirSync(path.dirname(hook), { recursive: true });
      fs.writeFileSync(hook, "#!/bin/sh\necho mine-ran >&2\n[ -f ok ] || { echo mine-failed >&2; exit 1; }\n");
      fs.chmodSync(hook, 0o755);
      expect(run(repo, "hook", "install").stdout).toContain("Added BugZero to");
      fakeBugzero(0);

      const blocked = push({ ...process.env, PATH: pathWithout(fakeBin) });

      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toContain("mine-ran");
      expect(blocked.stderr).toContain("mine-failed");
      expect(fs.existsSync(calls)).toBe(false);
    });
  });
});
