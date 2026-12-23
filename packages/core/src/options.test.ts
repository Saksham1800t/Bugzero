import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_TOOL_REQUESTS,
  DEFAULT_PATIENCE,
  resolveCommands,
  resolveAiReport,
  resolveFocusTests,
  resolveMaxAttempts,
  resolveMaxTokens,
  resolveMaxToolRequests,
  resolvePatience,
  resolveTimeoutMs,
  resolveTools,
  resolveTriageModel,
} from "./options";

describe("resolveTimeoutMs", () => {
  it("means no timeout when no value is given", () => {
    expect(resolveTimeoutMs(undefined)).toBeUndefined();
  });

  it.each([
    [1, 1000],
    [30, 30_000],
    [2.5, 2500],
    [0.5, 500],
  ])("converts %d seconds to %d ms", (seconds, ms) => {
    expect(resolveTimeoutMs(seconds)).toBe(ms);
  });

  it.each([
    ["zero", 0],
    ["a negative number", -5],
    ["NaN (e.g. from a non-numeric flag)", NaN],
    ["Infinity", Infinity],
  ])("rejects %s", (_label, value) => {
    expect(() => resolveTimeoutMs(value)).toThrow("--timeout must be a positive number of seconds");
  });
});

describe("resolveMaxAttempts", () => {
  it("defaults to 3 when no value is given", () => {
    expect(DEFAULT_MAX_ATTEMPTS).toBe(3);
    expect(resolveMaxAttempts(undefined)).toBe(3);
  });

  it.each([1, 3, 10, 50])("accepts the whole number %i", (value) => {
    expect(resolveMaxAttempts(value)).toBe(value);
  });

  it.each([
    ["zero", 0],
    ["a negative number", -2],
    ["a fraction", 2.5],
    ["NaN (e.g. from a non-numeric flag)", NaN],
    ["Infinity", Infinity],
  ])("rejects %s", (_label, value) => {
    expect(() => resolveMaxAttempts(value)).toThrow("--max-attempts must be a whole number of 1 or more");
  });
});

describe("resolvePatience", () => {
  it("defaults to 2 when nothing is set", () => {
    expect(DEFAULT_PATIENCE).toBe(2);
    expect(resolvePatience(undefined, undefined)).toBe(2);
  });

  it("uses the .bugzerorc value when there is no flag", () => {
    expect(resolvePatience(undefined, 4)).toBe(4);
  });

  it("lets the flag beat .bugzerorc", () => {
    expect(resolvePatience(1, 4)).toBe(1);
  });

  it("accepts 0, which turns it off", () => {
    expect(resolvePatience(0, undefined)).toBe(0);
    expect(resolvePatience(undefined, 0)).toBe(0);
  });

  it.each([
    ["a negative number", -1],
    ["a fraction", 1.5],
    ["NaN (e.g. from a non-numeric flag)", NaN],
    ["Infinity", Infinity],
  ])("rejects %s from the flag, naming the flag", (_label, value) => {
    expect(() => resolvePatience(value, undefined)).toThrow("--patience must be a whole number of 0 or more");
  });

  it.each([
    ["text", "two"],
    ["a negative number", -3],
    ["a fraction", 2.5],
    ["a list", [2]],
    ["null", null],
  ])("rejects %s from .bugzerorc, naming the file", (_label, value) => {
    expect(() => resolvePatience(undefined, value)).toThrow("patience in .bugzerorc must be a whole number of 0 or more");
  });

  it("does not let a bad .bugzerorc value matter when the flag is valid", () => {
    expect(resolvePatience(3, "nonsense")).toBe(3);
  });
});

describe("resolveMaxTokens", () => {
  it("sets no limit when nothing is set", () => {
    expect(resolveMaxTokens(undefined, undefined)).toBeUndefined();
  });

  it("uses the .bugzerorc value when there is no flag", () => {
    expect(resolveMaxTokens(undefined, 50_000)).toBe(50_000);
  });

  it("lets the flag beat .bugzerorc", () => {
    expect(resolveMaxTokens(1000, 50_000)).toBe(1000);
  });

  it("treats 0 as no limit, so the flag can lift a limit set in .bugzerorc", () => {
    expect(resolveMaxTokens(0, 50_000)).toBeUndefined();
    expect(resolveMaxTokens(undefined, 0)).toBeUndefined();
  });

  it.each([
    ["a negative number", -1],
    ["a fraction", 1.5],
    ["NaN (e.g. from a non-numeric flag)", NaN],
    ["Infinity", Infinity],
  ])("rejects %s from the flag, naming the flag", (_label, value) => {
    expect(() => resolveMaxTokens(value, undefined)).toThrow("--max-tokens must be a whole number of 0 or more");
  });

  it.each([
    ["text", "10000"],
    ["a negative number", -3],
    ["null", null],
    ["a list", [5000]],
  ])("rejects %s from .bugzerorc, naming the file", (_label, value) => {
    expect(() => resolveMaxTokens(undefined, value)).toThrow("maxTokens in .bugzerorc must be a whole number of 0 or more");
  });

  it("does not let a bad .bugzerorc value matter when the flag is valid", () => {
    expect(resolveMaxTokens(1000, "nonsense")).toBe(1000);
  });
});

describe("resolveAiReport", () => {
  it("is off when nothing is set, so hunt contacts no model unless asked", () => {
    expect(resolveAiReport(undefined, undefined)).toBe(false);
  });

  it("uses the .bugzerorc value when there is no flag", () => {
    expect(resolveAiReport(undefined, true)).toBe(true);
    expect(resolveAiReport(undefined, false)).toBe(false);
  });

  it("lets the flag beat .bugzerorc", () => {
    expect(resolveAiReport(false, true)).toBe(false);
    expect(resolveAiReport(true, false)).toBe(true);
  });

  it.each([
    ["text", "yes"],
    ["a number", 1],
    ["null", null],
    ["a list", [true]],
  ])("rejects %s in .bugzerorc, naming the file", (_label, value) => {
    expect(() => resolveAiReport(undefined, value)).toThrow("aiReport in .bugzerorc must be true or false");
  });
});

describe("resolveFocusTests", () => {
  it("is on when nothing is set", () => {
    expect(resolveFocusTests(undefined, undefined)).toBe(true);
  });

  it("uses the .bugzerorc value when there is no flag", () => {
    expect(resolveFocusTests(undefined, false)).toBe(false);
    expect(resolveFocusTests(undefined, true)).toBe(true);
  });

  it("lets the flag beat .bugzerorc", () => {
    expect(resolveFocusTests(false, true)).toBe(false);
    expect(resolveFocusTests(true, false)).toBe(true);
  });

  it.each([
    ["text", "no"],
    ["a number", 0],
    ["null", null],
    ["a list", [false]],
  ])("rejects %s in .bugzerorc, naming the file", (_label, value) => {
    expect(() => resolveFocusTests(undefined, value)).toThrow("focusTests in .bugzerorc must be true or false");
  });

  it("does not let a bad .bugzerorc value matter when the flag is given", () => {
    expect(resolveFocusTests(false, "nonsense")).toBe(false);
  });
});

describe("resolveTools", () => {
  it("is off unless turned on", () => {
    expect(resolveTools(undefined, undefined)).toBe(false);
  });

  it("is turned on by .bugzerorc or the flag, and the flag wins", () => {
    expect(resolveTools(undefined, true)).toBe(true);
    expect(resolveTools(true, undefined)).toBe(true);
    expect(resolveTools(true, false)).toBe(true);
    expect(resolveTools(false, true)).toBe(false);
  });

  it.each([["true"], [1], [null], [{}]])("rejects %j in .bugzerorc, so a typo cannot silently share files", (value) => {
    expect(() => resolveTools(undefined, value)).toThrow("tools in .bugzerorc must be true or false");
  });
});

describe("resolveMaxToolRequests", () => {
  it("defaults to 3", () => {
    expect(DEFAULT_MAX_TOOL_REQUESTS).toBe(3);
    expect(resolveMaxToolRequests(undefined, undefined)).toBe(3);
  });

  it("takes the flag over .bugzerorc", () => {
    expect(resolveMaxToolRequests(undefined, 5)).toBe(5);
    expect(resolveMaxToolRequests(1, 5)).toBe(1);
    expect(resolveMaxToolRequests(20, undefined)).toBe(20);
  });

  it.each([0, -1, 1.5, 21, Number.NaN])("rejects --max-tool-requests %s", (value) => {
    expect(() => resolveMaxToolRequests(value, undefined)).toThrow("--max-tool-requests must be a whole number from 1 to 20");
  });

  it.each([[0], ["3"], [null], [100]])("rejects %j in .bugzerorc, naming the file", (value) => {
    expect(() => resolveMaxToolRequests(undefined, value)).toThrow("maxToolRequests in .bugzerorc");
  });
});

describe("resolveTriageModel", () => {
  it("is off unless a model is named", () => {
    expect(resolveTriageModel(undefined, undefined)).toBeUndefined();
  });

  it("takes the flag over .bugzerorc", () => {
    expect(resolveTriageModel(undefined, "gemini-2.5-flash")).toBe("gemini-2.5-flash");
    expect(resolveTriageModel("ollama/llama3.2", "gemini-2.5-flash")).toBe("ollama/llama3.2");
  });

  it("trims the name", () => {
    expect(resolveTriageModel("  gpt-4o-mini ", undefined)).toBe("gpt-4o-mini");
  });

  it.each([[""], ["   "]])("rejects the blank flag %j, naming the flag", (value) => {
    expect(() => resolveTriageModel(value, undefined)).toThrow("--triage-model must be a model name");
  });

  it.each([[""], ["  "], [true], [false], [3], [null], [["gemini-2.5-flash"]]])("rejects %j in .bugzerorc, naming the file", (value) => {
    expect(() => resolveTriageModel(undefined, value)).toThrow("triageModel in .bugzerorc must be a model name");
  });
});

describe("resolveCommands", () => {
  it("overrides nothing when not set", () => {
    expect(resolveCommands(undefined)).toEqual({});
    expect(resolveCommands({})).toEqual({});
  });

  it("takes a command, or false to turn a step off, for any of the three steps", () => {
    expect(resolveCommands({ build: "tsc -p .", lint: false, test: "vitest run" })).toEqual({
      build: "tsc -p .",
      lint: false,
      test: "vitest run",
    });
  });

  it.each([["tsc"], [["tsc"]], [null], [true], [3]])("rejects %j in place of the object", (value) => {
    expect(() => resolveCommands(value)).toThrow("commands in .bugzerorc must be an object");
  });

  it.each(["tests", "Build", "typecheck"])("rejects the unknown step %s, so a typo is not silently ignored", (step) => {
    expect(() => resolveCommands({ [step]: "x" })).toThrow(`"${step}" is not a step`);
  });

  it.each([[""], ["   "], [true], [null], [5], [["tsc"]], [{}]])("rejects %j as a command", (value) => {
    expect(() => resolveCommands({ build: value })).toThrow("commands.build in .bugzerorc must be a command");
  });
});
