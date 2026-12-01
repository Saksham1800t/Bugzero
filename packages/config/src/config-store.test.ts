import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getLocalConfig, getProtectionSettings, getSelectedModel, saveLocalConfig } from "./config-store";

describe("config-store", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-config-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns an empty config when .bugzerorc does not exist", () => {
    expect(getLocalConfig(tmpDir)).toEqual({});
  });

  it("round-trips a saved config through getLocalConfig", () => {
    saveLocalConfig({ model: "deepseek/deepseek-r1" }, tmpDir);

    expect(fs.existsSync(path.join(tmpDir, ".bugzerorc"))).toBe(true);
    expect(getLocalConfig(tmpDir)).toEqual({ model: "deepseek/deepseek-r1" });
  });

  it("getSelectedModel defaults to deepseek/deepseek-chat when unconfigured", () => {
    expect(getSelectedModel(tmpDir)).toBe("deepseek/deepseek-chat");
  });

  it("getSelectedModel returns the configured model", () => {
    saveLocalConfig({ model: "openai/gpt-4o" }, tmpDir);
    expect(getSelectedModel(tmpDir)).toBe("openai/gpt-4o");
  });
});

describe("protected-path settings in .bugzerorc", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-config-protect-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const writeConfig = (value: unknown) =>
    fs.writeFileSync(path.join(tmpDir, ".bugzerorc"), typeof value === "string" ? value : JSON.stringify(value), "utf-8");

  it("is empty when the project sets nothing", () => {
    expect(getProtectionSettings(tmpDir)).toEqual({ protect: [], allow: [] });
  });

  it("reads protect and allow", () => {
    writeConfig({ model: "m", protect: ["config/prod.json", "migrations/**"], allow: [".env.example"] });

    expect(getProtectionSettings(tmpDir)).toEqual({
      protect: ["config/prod.json", "migrations/**"],
      allow: [".env.example"],
    });
  });

  it("leaves out blank entries", () => {
    writeConfig({ protect: ["", "config/prod.json"], allow: [".env.example", "  "] });

    expect(getProtectionSettings(tmpDir)).toEqual({ protect: ["config/prod.json"], allow: [".env.example"] });
  });

  it("stops on a list it cannot use, rather than protecting nothing", () => {
    writeConfig({ protect: "config/prod.json" });

    expect(() => getProtectionSettings(tmpDir)).toThrow('"protect"');
  });

  it("saving the model keeps the other settings (bugzero vibe used to erase them)", () => {
    writeConfig({ model: "old/model", protect: ["config/prod.json"], allow: [".env.example"] });

    saveLocalConfig({ model: "new/model" }, tmpDir);

    expect(getLocalConfig(tmpDir)).toEqual({
      model: "new/model",
      protect: ["config/prod.json"],
      allow: [".env.example"],
    });
  });
});

// Ignoring a settings file that cannot be used would silently drop the user's protect list and commands.
describe("a .bugzerorc that cannot be used", () => {
  let tmpDir: string;
  let file: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-config-broken-test-"));
    file = path.join(tmpDir, ".bugzerorc");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const write = (content: string | Buffer) => fs.writeFileSync(file, content);
  const read = () => getLocalConfig(tmpDir);

  it.each([
    ["is cut off", '{ "model": "m"'],
    ["has a trailing comma", '{ "protect": ["a.txt"], }'],
    ["has a comment", '{ // settings\n "model": "m" }'],
    ["is not JSON at all", "model: m"],
  ])("stops when it %s", (_name, content) => {
    write(content);

    expect(read).toThrow("is not valid JSON");
  });

  it("names the file and says what to do", () => {
    write("{ nope");

    expect(read).toThrow(file);
    expect(read).toThrow("Fix it, or delete the file");
  });

  it.each(['["a.txt"]', '"model"', "42", "true", "null"])("stops when it holds %s instead of an object", (content) => {
    write(content);

    expect(read).toThrow("must hold a JSON object");
  });

  it.each([
    ["protect", "a.txt"],
    ["protect", { a: 1 }],
    ["protect", null],
    ["protect", ["a.txt", 7]],
    ["allow", ".env.example"],
    ["allow", [null]],
  ])("stops when %s is %j rather than a list of text", (key, value) => {
    write(JSON.stringify({ [key]: value }));

    expect(read).toThrow(`"${key}" that is not a list of text`);
  });

  it.each([[7], [null], [["m"]]])("stops when model is %j rather than text", (model) => {
    write(JSON.stringify({ model }));

    expect(read).toThrow('"model" that is not text');
  });

  it("reads a file saved with a byte order mark, as some Windows editors do", () => {
    write(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{ "protect": ["a.txt"] }')]));

    expect(read()).toEqual({ protect: ["a.txt"] });
  });

  it.each([
    ["little-endian", [0xff, 0xfe]],
    ["big-endian", [0xfe, 0xff]],
  ])("says to save a UTF-16 file as UTF-8 (%s)", (_name, mark) => {
    write(Buffer.concat([Buffer.from(mark), Buffer.from('{ "model": "m" }', "utf16le")]));

    expect(read).toThrow("UTF-16");
    expect(read).toThrow("UTF-8");
  });

  it.each(["", "  \n\t\n"])("treats an empty file as no settings: %j", (content) => {
    write(content);

    expect(read()).toEqual({});
  });

  it("stops when it cannot be read", () => {
    fs.mkdirSync(file);

    expect(read).toThrow("could not be read");
  });

  it("keeps accepting keys it does not know", () => {
    write('{ "model": "m", "somethingElse": 1 }');

    expect(read()).toEqual({ model: "m", somethingElse: 1 });
  });

  it("is never overwritten when a model is saved", () => {
    const broken = '{ "protect": ["config/prod.json"], }';
    write(broken);

    expect(() => saveLocalConfig({ model: "new/model" }, tmpDir)).toThrow("is not valid JSON");
    expect(fs.readFileSync(file, "utf-8")).toBe(broken);
  });
});
