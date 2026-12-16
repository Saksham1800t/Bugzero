import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { discoverWorkspaces, findWorkspaceRoot, pnpmWorkspacePatterns } from "./workspaces";

describe("workspaces", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-workspaces-test-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const write = (relative: string, text: string) => {
    const file = path.join(root, ...relative.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const pkg = (relative: string, name?: string) => write(`${relative}/package.json`, JSON.stringify(name ? { name } : {}));
  const names = () => discoverWorkspaces(root)?.map((entry) => entry.name);
  const dirs = () => discoverWorkspaces(root)?.map((entry) => entry.relativeDir);

  describe("pnpmWorkspacePatterns", () => {
    it("reads the plain list, with quotes and comments", () => {
      const yaml = `packages:\n  - 'apps/*'   # the apps\n  - "packages/**"\n  - tools/cli\n  - '!**/test/**'\n\ncatalog:\n  - not-a-package\n`;

      expect(pnpmWorkspacePatterns(yaml)).toEqual(["apps/*", "packages/**", "tools/cli", "!**/test/**"]);
    });

    it("reads a list written on one line, and CRLF line endings", () => {
      expect(pnpmWorkspacePatterns("packages: ['a/*', \"b\"]\r\n")).toEqual(["a/*", "b"]);
      expect(pnpmWorkspacePatterns("packages:\r\n  - a\r\n  - b\r\n")).toEqual(["a", "b"]);
    });

    it("finds nothing in a file without packages", () => {
      expect(pnpmWorkspacePatterns("onlyBuiltDependencies:\n  - esbuild\n")).toEqual([]);
    });
  });

  describe("discoverWorkspaces", () => {
    it("is undefined for a folder that declares no workspaces", () => {
      write("package.json", JSON.stringify({ name: "solo" }));

      expect(discoverWorkspaces(root)).toBeUndefined();
    });

    it("is undefined for a folder without a package.json", () => {
      expect(discoverWorkspaces(root)).toBeUndefined();
    });

    it("finds the packages a pnpm-workspace.yaml lists", () => {
      write("pnpm-workspace.yaml", "packages:\n  - 'apps/*'\n  - 'packages/*'\n");
      pkg("apps/web", "@acme/web");
      pkg("packages/ui", "@acme/ui");
      pkg("packages/core", "@acme/core");
      write("packages/notes/readme.md", "not a package");

      expect(names()).toEqual(["@acme/web", "@acme/core", "@acme/ui"]);
      expect(dirs()).toEqual(["apps/web", "packages/core", "packages/ui"]);
    });

    it("finds the packages an npm workspaces array lists", () => {
      write("package.json", JSON.stringify({ name: "root", workspaces: ["packages/*"] }));
      pkg("packages/a", "a");

      expect(names()).toEqual(["a"]);
    });

    it("finds the packages of a Yarn workspaces object", () => {
      write("package.json", JSON.stringify({ name: "root", workspaces: { packages: ["libs/*"], nohoist: ["**/x"] } }));
      pkg("libs/a", "a");

      expect(names()).toEqual(["a"]);
    });

    it("prefers pnpm-workspace.yaml over package.json, as pnpm does", () => {
      write("package.json", JSON.stringify({ name: "root", workspaces: ["old/*"] }));
      write("pnpm-workspace.yaml", "packages:\n  - 'new/*'\n");
      pkg("old/a", "old-a");
      pkg("new/b", "new-b");

      expect(names()).toEqual(["new-b"]);
    });

    it("follows ** to any depth, and * inside a folder name", () => {
      write("pnpm-workspace.yaml", "packages:\n  - 'deep/**'\n  - 'lib-*'\n");
      pkg("deep/one/two", "two");
      pkg("deep/one", "one");
      pkg("lib-a", "lib-a");
      pkg("other", "other");

      expect(dirs()).toEqual(["deep/one", "deep/one/two", "lib-a"]);
    });

    it("names a single folder given without a wildcard", () => {
      write("pnpm-workspace.yaml", "packages:\n  - tools/cli\n");
      pkg("tools/cli", "cli");
      pkg("tools/other", "other");

      expect(names()).toEqual(["cli"]);
    });

    it("leaves out what a ! pattern names", () => {
      write("pnpm-workspace.yaml", "packages:\n  - 'packages/*'\n  - '!packages/legacy'\n");
      pkg("packages/a", "a");
      pkg("packages/legacy", "legacy");

      expect(names()).toEqual(["a"]);
    });

    it("never takes node_modules or hidden folders, or the root itself", () => {
      write("pnpm-workspace.yaml", "packages:\n  - '**'\n  - '.'\n");
      write("package.json", JSON.stringify({ name: "root" }));
      pkg("node_modules/dep", "dep");
      pkg(".hidden/x", "x");
      pkg("real", "real");

      expect(names()).toEqual(["real"]);
    });

    it("uses the folder as the name of a package that has none", () => {
      write("package.json", JSON.stringify({ workspaces: ["packages/*"] }));
      pkg("packages/unnamed");

      expect(names()).toEqual(["packages/unnamed"]);
    });

    it("skips a folder whose package.json cannot be read", () => {
      write("package.json", JSON.stringify({ workspaces: ["packages/*"] }));
      write("packages/broken/package.json", "{ not json");
      pkg("packages/ok", "ok");

      expect(names()).toEqual(["ok"]);
    });

    it("gives an empty list when the workspaces match nothing", () => {
      write("package.json", JSON.stringify({ workspaces: ["packages/*"] }));

      expect(discoverWorkspaces(root)).toEqual([]);
    });

    it("returns absolute folders", () => {
      write("package.json", JSON.stringify({ workspaces: ["packages/*"] }));
      pkg("packages/a", "a");

      expect(discoverWorkspaces(root)?.[0].dir).toBe(path.join(root, "packages", "a"));
    });
  });

  describe("findWorkspaceRoot", () => {
    it("finds the monorepo a package belongs to", () => {
      write("pnpm-workspace.yaml", "packages:\n  - 'packages/*'\n");
      pkg("packages/a", "a");

      expect(findWorkspaceRoot(path.join(root, "packages", "a"))).toBe(root);
    });

    it("is undefined for a folder the workspaces do not list", () => {
      write("pnpm-workspace.yaml", "packages:\n  - 'packages/*'\n");
      pkg("packages/a", "a");
      pkg("examples/demo", "demo");

      expect(findWorkspaceRoot(path.join(root, "examples", "demo"))).toBeUndefined();
    });

    it("is undefined for the root itself and for a lone project", () => {
      write("pnpm-workspace.yaml", "packages:\n  - 'packages/*'\n");
      pkg("packages/a", "a");

      expect(findWorkspaceRoot(root)).toBeUndefined();
    });
  });
});
