import Ajv, { type ErrorObject } from "ajv";
import fs from "fs";
import path from "path";

// Only the tests use this: it checks what --json printed against the schemas in docs/json-schema/.

export type SchemaName = "hunt" | "rescue" | "error";

const SCHEMA_DIR = path.resolve(__dirname, "../../../docs/json-schema");

export function readSchema(name: SchemaName): Record<string, any> {
  return JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, `${name}.schema.json`), "utf8"));
}

const ajv = new Ajv({ allErrors: true, strict: false });
const validators = new Map<SchemaName, ReturnType<Ajv["compile"]>>();

/** The problems with `value` against a schema, as short lines, or an empty list when it is valid. */
export function schemaProblems(name: SchemaName, value: unknown): string[] {
  let validate = validators.get(name);
  if (!validate) {
    validate = ajv.compile(readSchema(name));
    validators.set(name, validate);
  }
  if (validate(value)) return [];
  return (validate.errors ?? []).map((error: ErrorObject) => `${error.instancePath || "(document)"} ${error.message}`);
}

/** Which schema a document is for, going by what it says about itself. */
export function schemaFor(document: { command?: unknown; success?: unknown }): SchemaName {
  if (document.command === "hunt") return "hunt";
  if (document.command === "rescue") return "rescue";
  return "error";
}
