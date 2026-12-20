// Runs the benchmark: every fixture repaired from its recorded replies, offline, with no model contacted.
//   pnpm bench                          run them all
//   pnpm bench --only py-name-error     run some (repeat --only, or give a comma-separated list)
//   pnpm bench --json result.json       also write the result as JSON (see result.schema.json)
//   pnpm bench --strict                 a fixture that cannot run here counts as a failure
//   pnpm bench --list                   list the fixtures and what each needs
// The exit code is 0 when every fixture that ran was fixed.
import fs from "fs";
import { loadFixtures } from "./src/fixtures";
import { markdownSummary, passed, runBenchmark, summaryLine } from "./src/runner";

interface Args {
  only: string[];
  json?: string;
  strict: boolean;
  list: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { only: [], strict: false, list: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new Error(`${arg} needs a value.`);
      return next;
    };
    if (arg === "--only") args.only.push(...value().split(",").filter(Boolean));
    else if (arg === "--json") args.json = value();
    else if (arg === "--strict") args.strict = true;
    else if (arg === "--list") args.list = true;
    else throw new Error(`Unknown option ${arg}. Use --only, --json, --strict or --list.`);
  }
  return args;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const all = loadFixtures();
  const unknown = args.only.filter((id) => !all.some((fixture) => fixture.id === id));
  if (unknown.length > 0) throw new Error(`No such fixture: ${unknown.join(", ")}. Known: ${all.map((fixture) => fixture.id).join(", ")}.`);
  const fixtures = args.only.length > 0 ? all.filter((fixture) => args.only.includes(fixture.id)) : all;

  if (args.list) {
    for (const fixture of fixtures) console.log(`${fixture.id}  [${fixture.language}; needs ${fixture.needs.join(", ")}]  ${fixture.title}`);
    return 0;
  }

  console.log(`Running ${fixtures.length} fixture${fixtures.length === 1 ? "" : "s"} in replay mode (no model is contacted)...`);
  const result = await runBenchmark(fixtures);

  for (const item of result.results) {
    const note = item.note ? `: ${item.note}` : "";
    console.log(`  ${item.status.padEnd(9)} ${item.id} (${(item.durationMs / 1000).toFixed(1)} s)${note}`);
  }
  console.log(`\n${summaryLine(result)}`);

  if (args.json) fs.writeFileSync(args.json, JSON.stringify(result, null, 2) + "\n");
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdownSummary(result));

  const ok = passed(result, args.strict);
  if (!ok) console.error(args.strict && result.failed === 0 ? "Some fixtures could not run here, and --strict counts that as a failure." : "Some fixtures were not fixed.");
  return ok ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
);
