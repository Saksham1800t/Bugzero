// Checks a benchmark result document against result.schema.json. Used by the tests.
import fs from "fs";
import path from "path";
import Ajv from "ajv";

const schema = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "result.schema.json"), "utf8"));
const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);

/** What is wrong with a document, one line each; an empty list when it is valid. */
export function schemaProblems(document: unknown): string[] {
  if (validate(document)) return [];
  return (validate.errors ?? []).map((error) => `${error.instancePath || "(document)"} ${error.message}`);
}
