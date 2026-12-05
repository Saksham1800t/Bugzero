import type { ParsedError } from "@opspilot/shared";

// TypeScript: src/index.ts(10,5): error TS2345: Argument of type ...
const TS_ERROR_RE = /^(.+)\((\d+),(\d+)\):\s+error\s+TS\d+:\s+(.+)$/gm;

// ESLint: "  10:5  error  'foo' is not defined  no-undef"
const ESLINT_ERROR_RE = /^\s+(\d+):(\d+)\s+error\s+(.+)$/gm;

// Jest: "● test name › expect(...)"
const JEST_FAIL_RE = /● (.+)/g;
const JEST_FILE_RE = /FAIL\s+([\w/\\.\-]+)/g;

// pytest's "short test summary info" lines: "FAILED tests/test_a.py::test_add - assert 3 == 4" and
// "ERROR tests/test_b.py - ImportError: ...". Needing a .py path keeps other tools' FAILED lines out.
const PYTEST_LINE_RE = /^(?:FAILED|ERROR)[ \t]+(\S+?\.py)(?:::(.+?))?(?:[ \t]+-[ \t]+(.*))?$/gm;

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;

export function parseErrors(rawOutput: string): ParsedError[] {
  // Windows tools end lines with CRLF, and "." in the patterns above does not match a carriage return,
  // so without this no line would match.
  const output = rawOutput.replace(/\r\n/g, "\n");
  const errors: ParsedError[] = [];

  // --- TypeScript ---
  const tsMatches = [...output.matchAll(TS_ERROR_RE)];
  for (const m of tsMatches) {
    errors.push({
      type: "typescript",
      file: m[1].trim(),
      line: parseInt(m[2], 10),
      column: parseInt(m[3], 10),
      message: m[4].trim(),
      raw: m[0],
    });
  }

  if (errors.length > 0) return errors;

  // --- ESLint ---
  const eslintMatches = [...output.matchAll(ESLINT_ERROR_RE)];
  for (const m of eslintMatches) {
    errors.push({
      type: "eslint",
      line: parseInt(m[1], 10),
      column: parseInt(m[2], 10),
      message: m[3].trim(),
      raw: m[0],
    });
  }

  if (errors.length > 0) return errors;

  // --- Jest ---
  const jestFiles = [...output.matchAll(JEST_FILE_RE)].map((m) => m[1]);
  const jestFails = [...output.matchAll(JEST_FAIL_RE)];
  for (const m of jestFails) {
    errors.push({
      type: "jest",
      file: jestFiles[0],
      message: m[1].trim(),
      raw: m[0],
    });
  }

  if (errors.length > 0) return errors;

  // --- pytest: one error for each failed test or file that could not be imported ---
  for (const m of output.replace(ANSI_RE, "").matchAll(PYTEST_LINE_RE)) {
    const [raw, file, test, reason] = m;
    errors.push({
      type: "pytest",
      file,
      message: `${test ?? file}${reason ? ` - ${reason.trim()}` : ""}`,
      raw,
    });
  }

  if (errors.length > 0) return errors;

  // --- Fallback ---
  if (output.trim()) {
    errors.push({
      type: "unknown",
      message: output.slice(0, 500),
      raw: output,
    });
  }

  return errors;
}
