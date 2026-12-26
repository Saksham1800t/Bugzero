// Runs the live benchmark: every fixture repaired by each model you name. THIS CALLS REAL MODELS: requests may cost
// money, and the code a model writes is built and tested on this machine.
//   pnpm bench:live --model claude-haiku-5-5 --model gpt-4o-mini
//   pnpm bench:live --model ollama/qwen2.5-coder:7b --only py-name-error --runs 3
//   pnpm bench:live --model <name> --json live.json --markdown live.md
// Keys are read from your environment, not from a .env file.
import fs from "fs";
import { loadFixtures } from "./src/fixtures";
import { liveMarkdown, missingKey, parseLiveArgs, runComparison } from "./src/live";

async function main(): Promise<number> {
  const args = parseLiveArgs(process.argv.slice(2));
  const all = loadFixtures();
  const unknown = args.only.filter((id) => !all.some((fixture) => fixture.id === id));
  if (unknown.length > 0) throw new Error(`No such fixture: ${unknown.join(", ")}. Known: ${all.map((fixture) => fixture.id).join(", ")}.`);
  const fixtures = args.only.length > 0 ? all.filter((fixture) => args.only.includes(fixture.id)) : all;

  for (const model of args.models) {
    const key = missingKey(model, process.env);
    if (key) throw new Error(`${model} needs ${key} in your environment.`);
  }

  const runs = fixtures.length * args.models.length * args.runs;
  console.log(
    `Running ${runs} repair${runs === 1 ? "" : "s"} against real models: up to ${runs * args.maxAttempts} fix requests, and one more for each report. These may cost money.`
  );
  const result = await runComparison(fixtures, args.models, args, (run, sofar) => {
    const note = run.note ? `: ${run.note}` : "";
    console.log(`  ${run.status.padEnd(15)} ${run.model}  ${run.id} (${(run.durationMs / 1000).toFixed(1)} s)${note}`);
    // Written after every run, so stopping part way keeps what was paid for.
    if (args.json) fs.writeFileSync(args.json, JSON.stringify(sofar, null, 2) + "\n");
    if (args.markdown) fs.writeFileSync(args.markdown, liveMarkdown(sofar));
  });

  console.log(`\n${liveMarkdown(result)}`);
  // A low score is a result, not a failure. A run in which no model could be asked is a failure.
  return result.results.some((run) => run.status !== "error" && run.status !== "skipped") ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
);
