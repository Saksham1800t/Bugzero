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

// Go compiler, vet and test-build errors: "./main.go:8:2: undefined: greet" (".\\main.go" on Windows; older vet
// puts "vet: " in front). Needing a column keeps out the "file.go:9: message" lines a failed test prints.
const GO_COMPILE_RE = /^(?:vet: )?(?:\.[\\/])?([^\s:]+\.go):(\d+):(\d+): (.+)$/gm;

// A failed Go test (not a subtest, which is indented), and the line under it that says why.
const GO_TEST_FAIL_RE = /^--- FAIL: (\S+) \([\d.]+s\)$/;
const GO_TEST_DETAIL_RE = /^\s+([^\s:]+\.go):(\d+): (.*)$/;
const GO_OUTPUT_END_RE = /^(?:--- |=== |FAIL|ok\s|PASS|\?\s)/;

// rustc and cargo: "error[E0425]: cannot find value `x` in this scope" with " --> src/main.rs:4:20" under it.
// An error needs a code or a place to count, which keeps other tools' "error: ..." lines out; cargo's own
// summaries ("aborting due to ...", "could not compile ...", "test failed, ...") never count.
const RUST_ERROR_RE = /^error(?:\[(E\d+)\])?: (.+)$/;
const RUST_LOCATION_RE = /^\s*--> (.+?):(\d+):(\d+)\s*$/;
const RUST_SUMMARY_RE = /^(?:aborting due to|could not compile|test failed)/;

// cargo test: "test tests::it_adds ... FAILED" (a doc test's name has spaces), and under "---- name stdout ----"
// the panic, either "panicked at src/lib.rs:12:9:" with the reason on the next line, or the older
// "panicked at 'reason', src/lib.rs:12:9".
const RUST_TEST_FAIL_RE = /^test (.+?) \.\.\. FAILED$/;
const RUST_PANIC_OLD_RE = /panicked at '(.*)', (.+?):(\d+):(\d+)$/;
const RUST_PANIC_NEW_RE = /panicked at (.+?):(\d+):(\d+):?$/;

// javac, also as Gradle prints it: "/work/app/src/main/java/App.java:6: error: cannot find symbol", with the source
// line, a caret and "  symbol:   method greet()" under it. Maven's compiler plugin writes the same error as
// "[ERROR] /work/app/src/main/java/App.java:[6,9] cannot find symbol", and prints each one twice.
const JAVAC_ERROR_RE = /^(.+?\.java):(\d+): error: (.+)$/;
const MAVEN_COMPILE_RE = /^\[ERROR\] (.+?\.java):\[(\d+),(\d+)\] (.+)$/;
const JAVA_SYMBOL_RE = /^\s*(?:\[ERROR\]\s*)?symbol:\s+(.+?)\s*$/;

// Maven's summary of failed tests: "[ERROR] Failures: " or "[ERROR] Errors: ", then one "[ERROR]   Class.method:12 why"
// line for each. The test's file is taken to be where Maven and Gradle read tests from.
const MAVEN_TEST_HEADING_RE = /^\[ERROR\] (?:Failures|Errors): ?$/;
const MAVEN_TEST_LINE_RE = /^\[ERROR\] {3}(\S+?)(?::(\d+))?(?:\s+(.*))?$/;

// Gradle: "com.example.CalcTest > adds() FAILED", then "    org.opentest4j.AssertionFailedError: why at CalcTest.java:12".
const GRADLE_TEST_FAIL_RE = /^(\S+) > (.+?) FAILED$/;
const GRADLE_TEST_DETAIL_RE = /^\s+(\S+?)(?::\s(.*?))? at ([^\s:]+\.java):(\d+)\s*$/;

/** Where Maven and Gradle look for the source of a test class, such as "com.example.CalcTest$Inner". */
function javaTestFile(className: string): string {
  return `src/test/java/${className.split("$")[0].replace(/\./g, "/")}.java`;
}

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

  // --- Go compiler errors ---
  for (const m of output.matchAll(GO_COMPILE_RE)) {
    errors.push({
      type: "go",
      file: m[1],
      line: parseInt(m[2], 10),
      column: parseInt(m[3], 10),
      message: m[4].trim(),
      raw: m[0],
    });
  }

  if (errors.length > 0) return errors;

  // --- Go test failures: one error for each failed test ---
  const lines = output.split("\n");
  for (const [index, line] of lines.entries()) {
    const failed = line.match(GO_TEST_FAIL_RE);
    if (!failed) continue;

    let detail: RegExpMatchArray | null = null;
    let panic: string | undefined;
    for (const next of lines.slice(index + 1, index + 40)) {
      if (GO_OUTPUT_END_RE.test(next)) break;
      detail ??= next.match(GO_TEST_DETAIL_RE);
      if (panic === undefined && next.startsWith("panic: ")) panic = next.trim();
    }
    const reason = detail ? detail[3].trim() : panic;
    errors.push({
      type: "go",
      file: detail?.[1],
      line: detail ? parseInt(detail[2], 10) : undefined,
      message: reason ? `${failed[1]}: ${reason}` : failed[1],
      raw: line,
    });
  }

  if (errors.length > 0) return errors;

  // --- Rust compiler errors, then failed tests ---
  const rustLines = output.replace(ANSI_RE, "").split("\n");
  for (const [index, line] of rustLines.entries()) {
    const error = line.match(RUST_ERROR_RE);
    if (!error || RUST_SUMMARY_RE.test(error[2])) continue;

    const place = rustLines.slice(index + 1, index + 3).map((next) => next.match(RUST_LOCATION_RE)).find(Boolean);
    if (!error[1] && !place) continue;
    errors.push({
      type: "rust",
      file: place?.[1],
      line: place ? parseInt(place[2], 10) : undefined,
      column: place ? parseInt(place[3], 10) : undefined,
      message: error[1] ? `${error[1]}: ${error[2].trim()}` : error[2].trim(),
      raw: line,
    });
  }

  if (errors.length > 0) return errors;

  for (const [index, line] of rustLines.entries()) {
    const failed = line.match(RUST_TEST_FAIL_RE);
    if (!failed) continue;

    const name = failed[1];
    const start = rustLines.indexOf(`---- ${name} stdout ----`);
    let file: string | undefined;
    let lineNumber: number | undefined;
    let column: number | undefined;
    let reason: string | undefined;
    if (start !== -1) {
      for (const [offset, next] of rustLines.slice(start + 1, start + 40).entries()) {
        if (next.startsWith("---- ") || next === "failures:") break;
        const old = next.match(RUST_PANIC_OLD_RE);
        const current = old ? null : next.match(RUST_PANIC_NEW_RE);
        if (!old && !current) continue;
        [file, lineNumber, column] = old
          ? [old[2], parseInt(old[3], 10), parseInt(old[4], 10)]
          : [current![1], parseInt(current![2], 10), parseInt(current![3], 10)];
        reason = old ? old[1] : rustLines[start + 1 + offset + 1]?.trim();
        break;
      }
    }
    errors.push({
      type: "rust",
      file,
      line: lineNumber,
      column,
      message: reason ? `${name}: ${reason}` : name,
      raw: rustLines[index],
    });
  }

  if (errors.length > 0) return errors;

  // --- Java compiler errors (javac, Maven, Gradle), each listed once ---
  const javaLines = output.replace(ANSI_RE, "").split("\n");
  const seen = new Set<string>();
  for (const [index, line] of javaLines.entries()) {
    const javac = line.match(JAVAC_ERROR_RE);
    const maven = javac ? null : line.match(MAVEN_COMPILE_RE);
    if (!javac && !maven) continue;

    const file = (javac ?? maven)![1];
    const lineNumber = parseInt((javac ?? maven)![2], 10);
    const column = maven ? parseInt(maven[3], 10) : undefined;
    const message = (javac ? javac[3] : maven![4]).trim();
    const key = `${file}:${lineNumber}:${column ?? ""}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);

    let symbol: string | undefined;
    for (const next of javaLines.slice(index + 1, index + 5)) {
      if (JAVAC_ERROR_RE.test(next) || MAVEN_COMPILE_RE.test(next)) break;
      symbol ??= next.match(JAVA_SYMBOL_RE)?.[1];
    }
    errors.push({
      type: "java",
      file,
      line: lineNumber,
      column,
      message: symbol ? `${message} (${symbol})` : message,
      raw: line,
    });
  }

  if (errors.length > 0) return errors;

  // --- Java test failures: one error for each failed test ---
  for (const [index, line] of javaLines.entries()) {
    if (!MAVEN_TEST_HEADING_RE.test(line)) continue;
    for (const next of javaLines.slice(index + 1)) {
      const failed = next.match(MAVEN_TEST_LINE_RE);
      if (!failed) break;
      const name = failed[1];
      errors.push({
        type: "java",
        file: javaTestFile(name.slice(0, Math.max(name.lastIndexOf("."), 0))),
        line: failed[2] ? parseInt(failed[2], 10) : undefined,
        message: failed[3] ? `${name}: ${failed[3].trim()}` : name,
        raw: next,
      });
    }
  }

  for (const [index, line] of javaLines.entries()) {
    const failed = line.match(GRADLE_TEST_FAIL_RE);
    if (!failed) continue;

    let detail: RegExpMatchArray | null = null;
    for (const next of javaLines.slice(index + 1, index + 8)) {
      if (next.trim() === "") break;
      detail ??= next.match(GRADLE_TEST_DETAIL_RE);
    }
    const name = `${failed[1]}.${failed[2].replace(/\(\)$/, "")}`;
    const reason = detail ? (detail[2] ? `${detail[1]}: ${detail[2].trim()}` : detail[1]) : undefined;
    errors.push({
      type: "java",
      file: javaTestFile(failed[1]),
      line: detail ? parseInt(detail[4], 10) : undefined,
      message: reason ? `${name}: ${reason}` : name,
      raw: line,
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
