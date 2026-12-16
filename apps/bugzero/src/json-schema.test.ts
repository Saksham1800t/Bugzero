import { describe, expect, it } from "vitest";
import { buildErrorJson, buildHuntJson, buildRescueJson, JSON_SCHEMA_VERSION } from "./json-output";
import { readSchema, schemaFor, schemaProblems, type SchemaName } from "./validate-json";

// The contract: what --json prints is described by docs/json-schema/, field for field. Output that drops a field,
// or adds one nobody wrote down, fails here.

const info = { path: "/work/app", framework: "typescript", packageManager: "pnpm", reportPath: "/work/app/bugzero-report.md" };
const rescueInfo = { ...info, dryRun: false };

const huntDocuments: Record<string, unknown> = {
  "all passed": buildHuntJson(info, { build: { success: true }, lint: { success: true }, test: { success: true } }),
  "a step skipped": buildHuntJson(info, { build: { success: true }, lint: { success: true, skipped: true }, test: { success: true } }),
  "a step failed": buildHuntJson(info, { build: { success: false, output: "error TS2304" }, lint: { success: true }, test: { success: true } }),
  "a step timed out": buildHuntJson(info, { build: { success: false, timedOut: true, output: "" }, lint: { success: true }, test: { success: true } }),
  "a failed step with no output": buildHuntJson(info, { build: { success: false }, lint: { success: true }, test: { success: true } }),
};

const fixed = {
  rootCause: "Missing semicolon",
  explanation: "Added it",
  patches: [{ filePath: "src/a.ts", search: "x", replace: "y" }],
};

const rescueDocuments: Record<string, unknown> = {
  "already passing": buildRescueJson({ success: true, attempts: 0, finalOutput: "" }, rescueInfo),
  fixed: buildRescueJson(
    { success: true, attempts: 2, modelUsed: "deepseek/deepseek-chat", promptTokens: 100, completionTokens: 20, appliedFix: fixed },
    rescueInfo
  ),
  failed: buildRescueJson({ success: false, attempts: 3, error: "Max attempts (3) reached." }, rescueInfo),
  "dry run": buildRescueJson({ success: false, attempts: 0, error: "Dry-run: no files modified." }, { ...rescueInfo, dryRun: true }),
  "prompt preview": buildRescueJson({ success: false, attempts: 0, finalOutput: "error", promptPreview: "THE PROMPT" }, rescueInfo),
  "stopped by the token budget": buildRescueJson(
    { success: false, attempts: 1, error: "e", stoppedEarly: "token-budget", tokenBudget: { limit: 10_000, used: 9800, estimated: true } },
    rescueInfo
  ),
  "stopped for no progress": buildRescueJson({ success: false, attempts: 2, error: "e", stoppedEarly: "no-progress" }, rescueInfo),
};

const errorDocuments: Record<string, unknown> = { "an error": buildErrorJson("--timeout must be a positive number") };

function cases(name: SchemaName, documents: Record<string, unknown>) {
  return Object.entries(documents).map(([label, document]) => [name, label, document] as const);
}

describe("the output matches its schema", () => {
  it.each([...cases("hunt", huntDocuments), ...cases("rescue", rescueDocuments), ...cases("error", errorDocuments)])(
    "%s: %s",
    (name, _label, document) => {
      expect(schemaProblems(name, document)).toEqual([]);
      // What is printed is what was checked, not an object that only looks right in memory.
      expect(schemaProblems(name, JSON.parse(JSON.stringify(document)))).toEqual([]);
      expect(schemaFor(document as any)).toBe(name);
    }
  );
});

describe("schemaVersion", () => {
  it("is 1, and is the first thing in every document", () => {
    expect(JSON_SCHEMA_VERSION).toBe(1);
    for (const document of [...Object.values(huntDocuments), ...Object.values(rescueDocuments), ...Object.values(errorDocuments)]) {
      expect(Object.keys(document as object)[0]).toBe("schemaVersion");
      expect((document as { schemaVersion: number }).schemaVersion).toBe(1);
    }
  });

  it("is the version the schemas describe", () => {
    for (const name of ["hunt", "rescue", "error"] as const) {
      expect(readSchema(name).properties.schemaVersion.const).toBe(JSON_SCHEMA_VERSION);
    }
  });
});

describe("nothing is removed", () => {
  const full: Record<SchemaName, any> = {
    hunt: huntDocuments["a step failed"],
    rescue: rescueDocuments["fixed"],
    error: errorDocuments["an error"],
  };

  it.each(["hunt", "rescue", "error"] as const)("%s: leaving out any required field is caught", (name) => {
    const required: string[] = readSchema(name).required;
    expect(required.length).toBeGreaterThan(2);

    for (const field of required) {
      const without = { ...full[name] };
      delete without[field];
      expect(schemaProblems(name, without), `without ${field}`).not.toEqual([]);
    }
  });

  it.each(["hunt", "rescue", "error"] as const)("%s: every field the schema requires is in the output, and the reverse", (name) => {
    // If the output gained a field, it has to be written down in the schema; if it lost one, this fails.
    const emitted = Object.keys(full[name]).sort();
    const required = [...readSchema(name).required].sort();
    const described = Object.keys(readSchema(name).properties).sort();

    expect(emitted).toEqual(required);
    expect(described).toEqual(required);
  });

  it("hunt: the three steps, and the fields of a failed step, are all there", () => {
    const schema = readSchema("hunt");
    expect(schema.properties.steps.required).toEqual(["build", "lint", "test"]);
    expect(Object.keys(huntDocuments["a step failed"] as any).sort()).toEqual([...schema.required].sort());
    const failedStep = (huntDocuments["a step failed"] as any).steps.build;
    expect(Object.keys(failedStep).sort()).toEqual(["output", "status", "timedOut"]);
    expect(schema.definitions.step.then.required.sort()).toEqual(["output", "status", "timedOut"]);
  });
});

describe("the schema is not looser than it says", () => {
  it("rejects a document with the wrong command, version, or type of field", () => {
    const hunt: any = huntDocuments["all passed"];
    expect(schemaProblems("hunt", { ...hunt, command: "rescue" })).not.toEqual([]);
    expect(schemaProblems("hunt", { ...hunt, schemaVersion: 2 })).not.toEqual([]);
    expect(schemaProblems("hunt", { ...hunt, success: "yes" })).not.toEqual([]);
    expect(schemaProblems("hunt", { ...hunt, steps: { ...hunt.steps, build: { status: "unknown" } } })).not.toEqual([]);
    expect(schemaProblems("hunt", { ...hunt, steps: { ...hunt.steps, build: { status: "failed" } } })).not.toEqual([]);
  });

  it("rejects an outcome or stoppedEarly it does not list", () => {
    const rescue: any = rescueDocuments["fixed"];
    expect(schemaProblems("rescue", { ...rescue, outcome: "partly-fixed" })).not.toEqual([]);
    expect(schemaProblems("rescue", { ...rescue, stoppedEarly: "tired" })).not.toEqual([]);
    expect(schemaProblems("rescue", { ...rescue, attempts: -1 })).not.toEqual([]);
    expect(schemaProblems("rescue", { ...rescue, tokens: { prompt: 1 } })).not.toEqual([]);
  });

  it("accepts a later release's extra fields, since the format only grows", () => {
    expect(schemaProblems("hunt", { ...(huntDocuments["all passed"] as object), somethingNew: 1 })).toEqual([]);
    expect(schemaProblems("rescue", { ...(rescueDocuments["fixed"] as object), somethingNew: { a: 1 } })).toEqual([]);
    expect(schemaProblems("error", { ...(errorDocuments["an error"] as object), code: "E1" })).toEqual([]);
  });

  it("tells a hunt document from a rescue one and from an error", () => {
    expect(schemaProblems("rescue", huntDocuments["all passed"])).not.toEqual([]);
    expect(schemaProblems("hunt", rescueDocuments["fixed"])).not.toEqual([]);
    expect(schemaProblems("error", huntDocuments["all passed"])).not.toEqual([]);
  });
});
