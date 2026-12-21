// Turns Vitest's coverage summary into the JSON that shields.io draws as the README's coverage badge.
// CI writes it to the `badges` branch. Usage: node scripts/coverage-badge.mjs [coverage-summary.json]
import fs from "node:fs";

const COLOURS = [
  [90, "brightgreen"],
  [80, "green"],
  [70, "yellowgreen"],
  [60, "yellow"],
  [0, "orange"],
];

const file = process.argv[2] ?? "coverage/coverage-summary.json";

try {
  const pct = JSON.parse(fs.readFileSync(file, "utf8"))?.total?.lines?.pct;
  if (typeof pct !== "number") throw new Error(`${file} has no line coverage figure`);
  const color = COLOURS.find(([least]) => pct >= least)[1];
  // Rounded down, so the badge never claims more than was measured.
  const message = `${Math.floor(pct * 10) / 10}%`;
  console.log(JSON.stringify({ schemaVersion: 1, label: "coverage", message, color }));
} catch (error) {
  console.error(`coverage-badge: ${error.message}`);
  process.exitCode = 1;
}
