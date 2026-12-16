import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveWorkspaceTarget } from "./workspace-target";

describe("resolveWorkspaceTarget", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-target-test-"));
    write("pnpm-workspace.yaml", "packages:\n  - 'packages/*'\n  - 'apps/*'\n");
    pkg("packages/ui", "@acme/ui");
    pkg("packages/core", "@acme/core");
    pkg("apps/web", "web");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function write(relative: string, text: string) {
    const file = path.join(root, ...relative.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const pkg = (relative: string, name: string) => write(`${relative}/package.json`, JSON.stringify({ name }));

  it("finds a package by its name", () => {
    const target = resolveWorkspaceTarget(root, "@acme/ui");

    expect(target).toMatchObject({ name: "@acme/ui", relativeDir: "packages/ui", cwd: path.join(root, "packages", "ui"), root });
  });

  it.each(["packages/ui", "./packages/ui", "packages\\ui", "packages/ui/", " packages/ui "])("finds a package by its folder, written %j", (selector) => {
    expect(resolveWorkspaceTarget(root, selector).name).toBe("@acme/ui");
  });

  it("uses the package's own .bugzerorc when it has one, even if the root has one too", () => {
    write(".bugzerorc", "{}");
    write("packages/ui/.bugzerorc", "{}");

    const target = resolveWorkspaceTarget(root, "@acme/ui");

    expect(target.settingsFrom).toBe("package");
    expect(target.settingsDir).toBe(target.cwd);
  });

  it("uses the root's .bugzerorc when the package has none", () => {
    write(".bugzerorc", "{}");

    const target = resolveWorkspaceTarget(root, "@acme/ui");

    expect(target.settingsFrom).toBe("root");
    expect(target.settingsDir).toBe(root);
    expect(target.cwd).toBe(path.join(root, "packages", "ui"));
  });

  it("works from the package folder when neither has settings", () => {
    const target = resolveWorkspaceTarget(root, "web");

    expect(target.settingsFrom).toBe("none");
    expect(target.settingsDir).toBe(target.cwd);
  });

  it("lists the packages when none matches", () => {
    expect(() => resolveWorkspaceTarget(root, "nope")).toThrow(/No package named or in the folder "nope".*web \(apps\/web\).*@acme\/core \(packages\/core\).*@acme\/ui \(packages\/ui\)/);
  });

  it("does not match part of a name", () => {
    expect(() => resolveWorkspaceTarget(root, "ui")).toThrow("No package named");
  });

  it("asks for a name when given none", () => {
    expect(() => resolveWorkspaceTarget(root, "  ")).toThrow("needs the name or folder");
  });

  it("refuses a name that two packages share, and says to use the folder", () => {
    pkg("apps/web2", "web");

    expect(() => resolveWorkspaceTarget(root, "web")).toThrow(/more than one package.*apps\/web.*apps\/web2.*Use the folder/);
    expect(resolveWorkspaceTarget(root, "apps/web2").relativeDir).toBe("apps/web2");
  });

  it("says so when the folder is not a monorepo", () => {
    const lone = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-target-lone-"));
    try {
      fs.writeFileSync(path.join(lone, "package.json"), JSON.stringify({ name: "solo" }));

      expect(() => resolveWorkspaceTarget(lone, "x")).toThrow(/declares no workspaces.*Leave out --workspace/);
    } finally {
      fs.rmSync(lone, { recursive: true, force: true });
    }
  });

  it("points to the monorepo when --path is a package inside one", () => {
    expect(() => resolveWorkspaceTarget(path.join(root, "packages", "ui"), "x")).toThrow(`is itself a package of the monorepo at ${root}`);
  });

  it("says when the workspaces match no package", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-target-empty-"));
    try {
      fs.writeFileSync(path.join(empty, "package.json"), JSON.stringify({ workspaces: ["packages/*"] }));

      expect(() => resolveWorkspaceTarget(empty, "x")).toThrow("its workspaces match no package");
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });
});
