import { execFileSync, spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  HOOK_END,
  HOOK_START,
  hookBlock,
  hooksDirectory,
  installHook,
  pathFromTop,
  planInstall,
  planUninstall,
  repositoryTop,
  shellQuote,
  uninstallHook,
} from "./hook";

describe("shellQuote", () => {
  it("leaves plain words alone", () => {
    expect(shellQuote("packages/web")).toBe("packages/web");
    expect(shellQuote("@acme/web")).toBe("@acme/web");
  });

  it("quotes anything a shell would act on", () => {
    expect(shellQuote("my app")).toBe("'my app'");
    expect(shellQuote("a;rm -rf x")).toBe("'a;rm -rf x'");
    expect(shellQuote("$(whoami)")).toBe("'$(whoami)'");
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });
});

describe("hookBlock", () => {
  it("runs hunt without a model, and is marked at both ends", () => {
    const block = hookBlock();

    expect(block.startsWith(HOOK_START)).toBe(true);
    expect(block.endsWith(HOOK_END)).toBe(true);
    expect(block).toContain("bugzero hunt --no-ai-report ||");
    expect(block).toContain("./node_modules/.bin/bugzero hunt --no-ai-report ||");
  });

  it("stops the push only when the checks fail, and lets it go when bugzero is missing", () => {
    const block = hookBlock();

    expect(block).toContain("exit 1");
    expect(block.split("\n").filter((line) => line.includes("exit 1"))).toHaveLength(2);
    const missing = block.slice(block.indexOf("else"));
    expect(missing).not.toContain("exit");
    expect(missing).toContain("skipped");
  });

  it("passes on the path, package and time limit, quoted", () => {
    const block = hookBlock({ path: "my apps/web", workspace: "@acme/web", timeoutSeconds: 120 });

    expect(block).toContain("hunt --no-ai-report --path 'my apps/web' --workspace @acme/web --timeout 120 ||");
  });
});

describe("planInstall", () => {
  const block = hookBlock();

  it("creates a hook when there is none", () => {
    const plan = planInstall(undefined, block);

    expect(plan).toEqual({ ok: true, action: "created", content: `#!/bin/sh\n\n${block}\n` });
  });

  it("adds the block at the end of a shell hook, keeping what was there", () => {
    const plan = planInstall("#!/bin/sh\necho mine\n", block);

    expect(plan).toEqual({ ok: true, action: "added", content: `#!/bin/sh\necho mine\n\n${block}\n` });
  });

  it("adds it to a hook with no shebang, and to one without a final newline", () => {
    expect(planInstall("echo mine", block)).toMatchObject({ ok: true, action: "added", content: `echo mine\n\n${block}\n` });
  });

  it.each(["#!/bin/bash", "#!/usr/bin/env bash", "#!/usr/bin/env sh", "#!/bin/zsh", "#!/usr/bin/env -S bash -e", "#!/bin/dash"])(
    "accepts %s as a shell script",
    (shebang) => {
      expect(planInstall(`${shebang}\necho mine\n`, block)).toMatchObject({ ok: true, action: "added" });
    }
  );

  it.each(["#!/usr/bin/env node", "#!/usr/bin/env python3", "#!/usr/bin/perl", "#!/bin/ruby"])("refuses a hook run by %s", (shebang) => {
    const plan = planInstall(`${shebang}\nconsole.log(1)\n`, block);

    expect(plan.ok).toBe(false);
    expect((plan as { reason: string }).reason).toContain("not a shell script");
  });

  it("refuses a hook with an exit line, since the block might never run", () => {
    const plan = planInstall("#!/bin/sh\nrun-tests\nexit $?\n", block);

    expect(plan.ok).toBe(false);
    expect((plan as { reason: string }).reason).toContain("exit");
  });

  it("does not mistake a word that starts with exit for an exit line", () => {
    expect(planInstall("#!/bin/sh\nexiting=1\n", block).ok).toBe(true);
  });

  it("reports nothing to do when the block is already there, unchanged", () => {
    const first = planInstall("#!/bin/sh\necho mine\n", block) as { content: string };

    expect(planInstall(first.content, block)).toMatchObject({ ok: true, action: "unchanged", content: first.content });
  });

  it("replaces an older block in place, keeping what is around it", () => {
    const older = hookBlock({ path: "old" });
    const before = `#!/bin/sh\necho first\n\n${older}\n\necho last\n`;

    const plan = planInstall(before, hookBlock({ path: "new" })) as { ok: true; action: string; content: string };

    expect(plan.action).toBe("updated");
    expect(plan.content).toContain("--path new");
    expect(plan.content).not.toContain("--path old");
    expect(plan.content.startsWith("#!/bin/sh\necho first\n")).toBe(true);
    expect(plan.content.endsWith("echo last\n")).toBe(true);
    expect(plan.content.split(HOOK_START)).toHaveLength(2);
  });

  it("updates a block even when it holds a $ or a backslash in the new text", () => {
    const before = `#!/bin/sh\n${hookBlock()}\n`;

    const plan = planInstall(before, hookBlock({ path: "a$&b" })) as { content: string };

    expect(plan.content).toContain("'a$&b'");
  });
});

describe("planUninstall", () => {
  const block = hookBlock();

  it("says nothing was there when there is no block", () => {
    expect(planUninstall("#!/bin/sh\necho mine\n")).toEqual({ removed: false });
  });

  it("gives back exactly what was there before the block was added", () => {
    const original = "#!/bin/sh\necho mine\n";
    const installed = (planInstall(original, block) as { content: string }).content;

    expect(planUninstall(installed)).toEqual({ removed: true, content: original });
  });

  it("keeps what came after the block", () => {
    const plan = planUninstall(`#!/bin/sh\necho first\n\n${block}\n\necho last\n`);

    expect(plan).toEqual({ removed: true, content: "#!/bin/sh\necho first\n\necho last\n" });
  });

  it("removes the file when the hook was only BugZero's", () => {
    const created = (planInstall(undefined, block) as { content: string }).content;

    expect(planUninstall(created)).toEqual({ removed: true, content: undefined });
  });

  it("keeps a file that held only comments of its own", () => {
    const plan = planUninstall(`#!/bin/sh\n# my note\n\n${block}\n`);

    expect(plan).toEqual({ removed: true, content: "#!/bin/sh\n# my note\n" });
  });
});

describe("hooks in a real git repository", () => {
  let root: string;

  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const hookFile = () => path.join(root, ".git", "hooks", "pre-push");

  beforeEach(() => {
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-hook-test-")));
    git("init", "-q");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("finds the hooks folder and the top, from a folder inside", () => {
    fs.mkdirSync(path.join(root, "packages", "web"), { recursive: true });
    const inner = path.join(root, "packages", "web");

    expect(hooksDirectory(inner)).toBe(path.join(root, ".git", "hooks"));
    expect(repositoryTop(inner)).toBe(root);
    expect(pathFromTop(repositoryTop(inner), inner)).toBe("packages/web");
    expect(pathFromTop(root, root)).toBeUndefined();
  });

  it("follows core.hooksPath", () => {
    git("config", "core.hooksPath", ".githooks");

    expect(hooksDirectory(root)).toBe(path.join(root, ".githooks"));
    expect(installHook(root).file).toBe(path.join(root, ".githooks", "pre-push"));
    expect(fs.existsSync(path.join(root, ".githooks", "pre-push"))).toBe(true);
  });

  it("says so, with a way forward, for a folder that is not in a repository", () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-hook-outside-"));
    try {
      expect(() => installHook(outside)).toThrow(/not inside a git repository.*git init/);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it("installs a hook file that is executable and passes a shell syntax check", () => {
    const result = installHook(root, { path: "packages/web", timeoutSeconds: 60 });

    expect(result).toEqual({ file: hookFile(), action: "created", backup: undefined });
    const text = fs.readFileSync(hookFile(), "utf8");
    expect(text.startsWith("#!/bin/sh\n")).toBe(true);
    if (process.platform !== "win32") expect(fs.statSync(hookFile()).mode & 0o111).not.toBe(0);
    const syntax = spawnSync("sh", ["-n", hookFile()], { encoding: "utf8" });
    if (!syntax.error) expect(syntax.status, syntax.stderr).toBe(0);
  });

  it("installing twice changes nothing the second time", () => {
    installHook(root);
    const first = fs.readFileSync(hookFile(), "utf8");

    expect(installHook(root).action).toBe("unchanged");
    expect(fs.readFileSync(hookFile(), "utf8")).toBe(first);
  });

  it("adds to the person's own hook, keeping a copy of it next to it", () => {
    fs.mkdirSync(path.dirname(hookFile()), { recursive: true });
    fs.writeFileSync(hookFile(), "#!/bin/sh\necho mine\n");

    const result = installHook(root);

    expect(result.action).toBe("added");
    expect(result.backup).toBe(`${hookFile()}.bugzero.bak`);
    expect(fs.readFileSync(result.backup as string, "utf8")).toBe("#!/bin/sh\necho mine\n");
    expect(fs.readFileSync(hookFile(), "utf8")).toContain("echo mine");
    expect(fs.readFileSync(hookFile(), "utf8")).toContain(HOOK_START);
  });

  it("does not overwrite an earlier copy of the person's hook when installing again", () => {
    fs.mkdirSync(path.dirname(hookFile()), { recursive: true });
    fs.writeFileSync(hookFile(), "#!/bin/sh\necho mine\n");
    installHook(root);

    installHook(root, { path: "other" }); // updates the block in place; the original copy must survive

    expect(fs.readFileSync(`${hookFile()}.bugzero.bak`, "utf8")).toBe("#!/bin/sh\necho mine\n");
  });

  it("does not make a second copy when an earlier one exists under the old name (.opspilot.bak)", () => {
    fs.mkdirSync(path.dirname(hookFile()), { recursive: true });
    fs.writeFileSync(hookFile(), "#!/bin/sh\necho mine\n");
    fs.writeFileSync(`${hookFile()}.opspilot.bak`, "#!/bin/sh\necho the original\n");

    installHook(root);

    expect(fs.existsSync(`${hookFile()}.bugzero.bak`)).toBe(false);
    expect(fs.readFileSync(`${hookFile()}.opspilot.bak`, "utf8")).toBe("#!/bin/sh\necho the original\n");
  });

  it("refuses a hook it cannot add to safely, changing nothing, and prints the lines to add by hand", () => {
    fs.mkdirSync(path.dirname(hookFile()), { recursive: true });
    fs.writeFileSync(hookFile(), "#!/usr/bin/env node\nconsole.log('mine');\n");

    expect(() => installHook(root)).toThrow(/not a shell script[\s\S]*bugzero pre-push/);

    expect(fs.readFileSync(hookFile(), "utf8")).toBe("#!/usr/bin/env node\nconsole.log('mine');\n");
    expect(fs.existsSync(`${hookFile()}.bugzero.bak`)).toBe(false);
  });

  it("uninstalls back to the person's own hook, and deletes a hook that was only BugZero's", () => {
    fs.mkdirSync(path.dirname(hookFile()), { recursive: true });
    fs.writeFileSync(hookFile(), "#!/bin/sh\necho mine\n");
    installHook(root);

    expect(uninstallHook(root)).toEqual({ file: hookFile(), action: "removed" });
    expect(fs.readFileSync(hookFile(), "utf8")).toBe("#!/bin/sh\necho mine\n");

    fs.rmSync(hookFile());
    installHook(root);
    expect(uninstallHook(root)).toEqual({ file: hookFile(), action: "deleted" });
    expect(fs.existsSync(hookFile())).toBe(false);
  });

  it("says nothing was installed when there is no hook, or none of BugZero's", () => {
    expect(uninstallHook(root).action).toBe("not-installed");
    fs.mkdirSync(path.dirname(hookFile()), { recursive: true });
    fs.writeFileSync(hookFile(), "#!/bin/sh\necho mine\n");

    expect(uninstallHook(root).action).toBe("not-installed");
    expect(fs.readFileSync(hookFile(), "utf8")).toBe("#!/bin/sh\necho mine\n");
  });
});
