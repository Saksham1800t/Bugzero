// Reads the benchmark fixtures: each is a small broken project, what its failure looks like, and the replies a model
// gave when asked to fix it. Used by the tests, and by the runner that goes through all of them.
import fs from "fs";
import path from "path";
import { aiProvider, type ReplayTape } from "./native";

/** Where the fixtures are */
export const FIXTURES_DIR = path.resolve(__dirname, "..", "fixtures");

export type FixtureStep = "build" | "lint" | "test";
const STEPS: readonly string[] = ["build", "lint", "test"];

export interface Fixture {
  /** The folder's name */
  id: string;
  title: string;
  language: string;
  description: string;
  /** The step that fails first, and text its output contains */
  fails: { step: FixtureStep; contains: string };
  /** The files, relative to the project, that the recorded replies change */
  fixes: string[];
  /** The broken project: copied before each run, never run in place */
  projectDir: string;
  /** The recorded replies */
  tape: ReplayTape;
  /** How many replies are fix attempts: all but the last, which writes the report */
  attempts: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown, where: string): string => {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${where} must be some text.`);
  return value;
};

/** Reads and checks one fixture folder. Throws an Error that names the fixture and what is wrong. */
export function loadFixture(dir: string): Fixture {
  const id = path.basename(dir);
  const manifestFile = path.join(dir, "fixture.json");
  const where = `Fixture ${id}`;

  let manifest: unknown;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  } catch (error) {
    throw new Error(`${where}: could not read fixture.json: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isObject(manifest)) throw new Error(`${where}: fixture.json must be a JSON object.`);
  if (manifest.id !== id) throw new Error(`${where}: "id" in fixture.json is ${JSON.stringify(manifest.id)}, but the folder is named ${id}.`);

  const fails = manifest.fails;
  if (!isObject(fails) || typeof fails.step !== "string" || !STEPS.includes(fails.step)) {
    throw new Error(`${where}: "fails.step" must be one of ${STEPS.join(", ")}.`);
  }
  const fixes = manifest.fixes;
  if (!Array.isArray(fixes) || fixes.length === 0 || fixes.some((file) => typeof file !== "string" || file === "")) {
    throw new Error(`${where}: "fixes" must list the files the replies change.`);
  }

  const projectDir = path.join(dir, "project");
  if (!fs.existsSync(path.join(projectDir, "package.json"))) throw new Error(`${where}: project/package.json is missing.`);

  const tape = aiProvider.loadTape(path.join(dir, "replies.json"));
  if (tape.replies.length < 2) {
    throw new Error(`${where}: replies.json needs at least one fix reply and the report reply after it.`);
  }

  return {
    id,
    title: text(manifest.title, `${where}: "title"`),
    language: text(manifest.language, `${where}: "language"`),
    description: text(manifest.description, `${where}: "description"`),
    fails: { step: fails.step as FixtureStep, contains: text(fails.contains, `${where}: "fails.contains"`) },
    fixes: fixes as string[],
    projectDir,
    tape,
    attempts: tape.replies.length - 1,
  };
}

/** Every fixture, by folder name. */
export function loadFixtures(root: string = FIXTURES_DIR): Fixture[] {
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => loadFixture(path.join(root, name)));
}

/** Copies a fixture's broken project into `dest` (made if it does not exist). */
export function copyProject(fixture: Fixture, dest: string): void {
  fs.cpSync(fixture.projectDir, dest, { recursive: true });
}
