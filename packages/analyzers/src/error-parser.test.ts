import { describe, expect, it } from "vitest";
import { parseErrors } from "./error-parser";

describe("parseErrors", () => {
  it("parses TypeScript compiler errors", () => {
    const output = `src/index.ts(10,5): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.`;
    const errors = parseErrors(output);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      type: "typescript",
      file: "src/index.ts",
      line: 10,
      column: 5,
      message: "Argument of type 'string' is not assignable to parameter of type 'number'.",
    });
  });

  it("parses multiple TypeScript errors from the same output", () => {
    const output = [
      `src/a.ts(1,1): error TS2304: Cannot find name 'foo'.`,
      `src/b.ts(2,2): error TS2322: Type 'number' is not assignable to type 'string'.`,
    ].join("\n");

    const errors = parseErrors(output);
    expect(errors).toHaveLength(2);
    expect(errors.map((e) => e.file)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("parses ESLint errors when there is no TypeScript error", () => {
    const output = `
/project/src/index.ts
  10:5  error  'foo' is not defined  no-undef
`;
    const errors = parseErrors(output);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      type: "eslint",
      line: 10,
      column: 5,
    });
    expect(errors[0].message).toContain("'foo' is not defined");
  });

  it("parses Jest failures when there is no TypeScript or ESLint error", () => {
    const output = `
FAIL src/sum.test.ts
● sum › adds two numbers
`;
    const errors = parseErrors(output);

    expect(errors).toHaveLength(1);
    expect(errors[0].type).toBe("jest");
    expect(errors[0].file).toBe("src/sum.test.ts");
    expect(errors[0].message).toContain("sum › adds two numbers");
  });

  it("prefers TypeScript errors over ESLint/Jest patterns present in the same output", () => {
    const output = [
      `src/index.ts(1,1): error TS2304: Cannot find name 'foo'.`,
      `  2:2  error  'bar' is not defined  no-undef`,
    ].join("\n");

    const errors = parseErrors(output);
    expect(errors).toHaveLength(1);
    expect(errors[0].type).toBe("typescript");
  });

  it("falls back to an 'unknown' error for unrecognized non-empty output", () => {
    const output = "Something went wrong in a way we don't recognize.";
    const errors = parseErrors(output);

    expect(errors).toHaveLength(1);
    expect(errors[0].type).toBe("unknown");
    expect(errors[0].message).toBe(output);
    expect(errors[0].raw).toBe(output);
  });

  it("truncates unknown error messages to 500 characters", () => {
    const output = "x".repeat(1000);
    const errors = parseErrors(output);

    expect(errors[0].type).toBe("unknown");
    expect(errors[0].message).toHaveLength(500);
    expect(errors[0].raw).toHaveLength(1000);
  });

  it("returns an empty array for empty/whitespace-only output", () => {
    expect(parseErrors("")).toEqual([]);
    expect(parseErrors("   \n  ")).toEqual([]);
  });
});

describe("parseErrors with Windows line endings", () => {
  it("finds TypeScript and ESLint errors in output that ends its lines with CRLF", () => {
    const ts = ["src/a.ts(1,1): error TS2304: Cannot find name 'foo'.", "src/b.ts(2,2): error TS2322: Bad type."].join("\r\n") + "\r\n";
    expect(parseErrors(ts).map((e) => e.type)).toEqual(["typescript", "typescript"]);

    const eslint = "/p/src/a.ts\r\n  10:5  error  'foo' is not defined  no-undef\r\n";
    expect(parseErrors(eslint)).toHaveLength(1);
    expect(parseErrors(eslint)[0].type).toBe("eslint");
  });
});

describe("parseErrors with pytest output", () => {
  const failures = [
    "============================= test session starts =============================",
    "platform linux -- Python 3.12.3, pytest-8.1.1, pluggy-1.4.0",
    "collected 4 items",
    "",
    "tests/test_math.py .F                                                      [ 50%]",
    "tests/test_text.py F.                                                      [100%]",
    "",
    "=================================== FAILURES ===================================",
    "__________________________________ test_add ____________________________________",
    "",
    "    def test_add():",
    ">       assert add(1, 2) == 4",
    "E       assert 3 == 4",
    "E        +  where 3 = add(1, 2)",
    "",
    "tests/test_math.py:5: AssertionError",
    "=========================== short test summary info ============================",
    "FAILED tests/test_math.py::test_add - assert 3 == 4",
    "FAILED tests/test_text.py::TestShout::test_loud - NameError: name 'shout' is not defined",
    "========================= 2 failed, 2 passed in 0.12s ==========================",
  ].join("\n");

  it("counts one error for each failed test in the summary", () => {
    const errors = parseErrors(failures);

    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatchObject({
      type: "pytest",
      file: "tests/test_math.py",
      message: "test_add - assert 3 == 4",
    });
    expect(errors[1]).toMatchObject({
      type: "pytest",
      file: "tests/test_text.py",
      message: "TestShout::test_loud - NameError: name 'shout' is not defined",
    });
  });

  it("counts a file that failed to import as an error, with its reason", () => {
    const output = [
      "==================================== ERRORS ====================================",
      "_________________________ ERROR collecting tests/test_broken.py _________________",
      "ImportError while importing test module '/work/tests/test_broken.py'.",
      "E   ModuleNotFoundError: No module named 'missing_package'",
      "=========================== short test summary info ============================",
      "ERROR tests/test_broken.py",
      "!!!!!!!!!!!!!!!!!!!! Interrupted: 1 error during collection !!!!!!!!!!!!!!!!!!!!",
      "=============================== 1 error in 0.08s ===============================",
    ].join("\n");

    const errors = parseErrors(output);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ type: "pytest", file: "tests/test_broken.py", message: "tests/test_broken.py" });
  });

  it("keeps the reason that newer pytest adds to an error line", () => {
    const output = "ERROR tests/test_broken.py - ModuleNotFoundError: No module named 'missing_package'";

    expect(parseErrors(output)[0]).toMatchObject({
      type: "pytest",
      file: "tests/test_broken.py",
      message: "tests/test_broken.py - ModuleNotFoundError: No module named 'missing_package'",
    });
  });

  it("reads Windows line endings and colours", () => {
    const output = failures.replace(/FAILED/g, "\u001b[31mFAILED\u001b[0m").replace(/\n/g, "\r\n");

    expect(parseErrors(output)).toHaveLength(2);
  });

  it("lets a parametrised test or a long path through", () => {
    const output = "FAILED src/pkg/tests/test_deep.py::test_cases[1-2-3] - assert 1 + 2 == 4";

    expect(parseErrors(output)[0]).toMatchObject({
      type: "pytest",
      file: "src/pkg/tests/test_deep.py",
      message: "test_cases[1-2-3] - assert 1 + 2 == 4",
    });
  });

  it("does not take other tools' FAILED lines for pytest", () => {
    const errors = parseErrors("FAILED to compile the project\nERROR something went wrong");

    expect(errors[0].type).toBe("unknown");
  });

  it("leaves a passing run, which has nothing to parse, as no errors of this kind", () => {
    const output = "tests/test_math.py ..  [100%]\n======= 2 passed in 0.01s =======";

    expect(parseErrors(output).some((error) => error.type === "pytest")).toBe(false);
  });

  it("still prefers the formats it knew before", () => {
    const output = "src/a.ts(1,1): error TS2304: Cannot find name 'x'.\nFAILED tests/test_a.py::test_a - assert 0";

    expect(parseErrors(output)[0].type).toBe("typescript");
  });
});

describe("parseErrors with Go output", () => {
  it("counts each compiler error of go build, with its place", () => {
    const output = [
      "# example.com/hello",
      "./main.go:8:2: undefined: greet",
      './main.go:12:15: cannot use "x" (untyped string constant) as int value in argument to add',
      "pkg/util/util.go:3:1: syntax error: unexpected }",
    ].join("\n");

    const errors = parseErrors(output);

    expect(errors).toHaveLength(3);
    expect(errors[0]).toMatchObject({ type: "go", file: "main.go", line: 8, column: 2, message: "undefined: greet" });
    expect(errors[1]).toMatchObject({ type: "go", file: "main.go", line: 12, column: 15 });
    expect(errors[2]).toMatchObject({ type: "go", file: "pkg/util/util.go", line: 3, message: "syntax error: unexpected }" });
  });

  it("reads Windows paths and line endings", () => {
    const output = "# example.com/hello\r\n.\\main.go:8:2: undefined: greet\r\n";

    expect(parseErrors(output)[0]).toMatchObject({ type: "go", file: "main.go", line: 8, message: "undefined: greet" });
  });

  it("counts the errors of go vet, which come with a prefix on older versions", () => {
    const output = [
      "# example.com/hello",
      './main.go:7:2: fmt.Printf format %d has arg "x" of wrong type string',
      "vet: ./util.go:4:6: declared and not used: unused",
    ].join("\n");

    const errors = parseErrors(output);

    expect(errors).toHaveLength(2);
    expect(errors[1]).toMatchObject({ type: "go", file: "util.go", line: 4, message: "declared and not used: unused" });
  });

  it("counts a test file that does not compile as compile errors, not as a failed test", () => {
    const output = [
      "# example.com/hello [example.com/hello.test]",
      "./hello_test.go:9:14: undefined: Add",
      "FAIL\texample.com/hello [build failed]",
      "FAIL",
    ].join("\n");

    const errors = parseErrors(output);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ type: "go", file: "hello_test.go", line: 9, message: "undefined: Add" });
  });

  it("counts each failed test, with the line that says why", () => {
    const output = [
      "=== RUN   TestAdd",
      "--- FAIL: TestAdd (0.00s)",
      "    math_test.go:9: Add(1, 2) = 3, want 4",
      "=== RUN   TestSub",
      "--- FAIL: TestSub (0.00s)",
      "    math_test.go:15: Sub(5, 3) = 1, want 2",
      "FAIL",
      "FAIL\texample.com/math\t0.004s",
      "FAIL",
    ].join("\n");

    const errors = parseErrors(output);

    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatchObject({
      type: "go",
      file: "math_test.go",
      line: 9,
      message: "TestAdd: Add(1, 2) = 3, want 4",
    });
    expect(errors[1]).toMatchObject({ type: "go", file: "math_test.go", line: 15, message: "TestSub: Sub(5, 3) = 1, want 2" });
  });

  it("counts a failed test with subtests once", () => {
    const output = [
      "--- FAIL: TestTable (0.00s)",
      "    --- FAIL: TestTable/negative (0.00s)",
      "        table_test.go:21: got -1, want 1",
      "FAIL",
      "FAIL\texample.com/table\t0.003s",
    ].join("\n");

    const errors = parseErrors(output);

    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain("TestTable");
  });

  it("counts a test that panicked, with the panic as the reason", () => {
    const output = [
      "--- FAIL: TestIndex (0.00s)",
      "panic: runtime error: index out of range [3] with length 3 [recovered]",
      "\tpanic: runtime error: index out of range [3] with length 3",
      "",
      "goroutine 7 [running]:",
      "FAIL\texample.com/idx\t0.005s",
    ].join("\n");

    const errors = parseErrors(output);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      type: "go",
      message: "TestIndex: panic: runtime error: index out of range [3] with length 3 [recovered]",
    });
  });

  it("counts a failed test that gave no reason", () => {
    const errors = parseErrors("--- FAIL: TestQuiet (0.01s)\nFAIL\nFAIL\texample.com/q\t0.01s");

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ type: "go", message: "TestQuiet" });
  });

  it("does not take other tools' file:line:column text for compiler errors", () => {
    const errors = parseErrors("see notes.txt:3:4: nothing to do with Go");

    expect(errors[0].type).toBe("unknown");
  });

  it("leaves a passing run, which has nothing to parse, as no errors of this kind", () => {
    const output = "ok  \texample.com/math\t0.004s\nPASS";

    expect(parseErrors(output).some((error) => error.type === "go")).toBe(false);
  });

  it("still prefers the formats it knew before", () => {
    const output = "src/a.ts(1,1): error TS2304: Cannot find name 'x'.\n./main.go:8:2: undefined: greet";

    expect(parseErrors(output)[0].type).toBe("typescript");
  });
});

describe("parseErrors with Rust output", () => {
  const compileError = [
    "   Compiling hello v0.1.0 (/work/hello)",
    "error[E0425]: cannot find value `x` in this scope",
    " --> src/main.rs:4:20",
    "  |",
    "4 |     println!(\"{}\", x);",
    "  |                    ^ not found in this scope",
    "",
    "error[E0308]: mismatched types",
    "  --> src/lib.rs:12:9",
    "   |",
    "12 |     let n: i32 = \"five\";",
    "   |            ---   ^^^^^^ expected `i32`, found `&str`",
    "",
    "warning: unused variable: `y`",
    " --> src/main.rs:2:9",
    "",
    "error: aborting due to 2 previous errors; 1 warning emitted",
    "",
    "Some errors have detailed explanations: E0308, E0425.",
    "For more information about an error, try `rustc --explain E0308`.",
    "error: could not compile `hello` (bin \"hello\") due to 2 previous errors; 1 warning emitted",
  ].join("\n");

  it("counts each compiler error, with its code and place, but not warnings or the summary", () => {
    const errors = parseErrors(compileError);

    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatchObject({
      type: "rust",
      file: "src/main.rs",
      line: 4,
      column: 20,
      message: "E0425: cannot find value `x` in this scope",
    });
    expect(errors[1]).toMatchObject({ type: "rust", file: "src/lib.rs", line: 12, column: 9, message: "E0308: mismatched types" });
  });

  it("counts an error with a place but no code, such as a syntax error", () => {
    const output = "error: expected one of `!` or `::`, found `}`\n --> src/main.rs:6:1\n  |\n6 | }";

    expect(parseErrors(output)[0]).toMatchObject({
      type: "rust",
      file: "src/main.rs",
      line: 6,
      column: 1,
      message: "expected one of `!` or `::`, found `}`",
    });
  });

  it("counts an error with a code but no place", () => {
    const errors = parseErrors("error[E0463]: can't find crate for `serde`");

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ type: "rust", message: "E0463: can't find crate for `serde`" });
  });

  it("does not take another tool's error: line for a Rust error", () => {
    const errors = parseErrors("error: something went wrong\nerror: could not compile `hello` due to 1 previous error");

    expect(errors[0].type).toBe("unknown");
  });

  it("reads Windows line endings, paths and colours", () => {
    const output = compileError
      .replace(/src\/main.rs/g, "src\\main.rs")
      .replace(/error\[E0425\]/, "\u001b[1m\u001b[31merror[E0425]\u001b[0m")
      .replace(/\n/g, "\r\n");

    const errors = parseErrors(output);

    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatchObject({ file: "src\\main.rs", line: 4 });
  });

  const failures = [
    "running 3 tests",
    "test tests::it_adds ... FAILED",
    "test tests::it_subs ... ok",
    "test tests::it_panics ... FAILED",
    "",
    "failures:",
    "",
    "---- tests::it_adds stdout ----",
    "thread 'tests::it_adds' panicked at src/lib.rs:12:9:",
    "assertion `left == right` failed",
    "  left: 3",
    " right: 4",
    "note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace",
    "",
    "---- tests::it_panics stdout ----",
    "thread 'tests::it_panics' panicked at 'index out of bounds: the len is 3 but the index is 7', src/lib.rs:20:5",
    "",
    "failures:",
    "    tests::it_adds",
    "    tests::it_panics",
    "",
    "test result: FAILED. 1 passed; 2 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s",
    "",
    "error: test failed, to rerun pass `--lib`",
  ].join("\n");

  it("counts each failed test, with where it panicked and why", () => {
    const errors = parseErrors(failures);

    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatchObject({
      type: "rust",
      file: "src/lib.rs",
      line: 12,
      column: 9,
      message: "tests::it_adds: assertion `left == right` failed",
    });
    expect(errors[1]).toMatchObject({
      type: "rust",
      file: "src/lib.rs",
      line: 20,
      column: 5,
      message: "tests::it_panics: index out of bounds: the len is 3 but the index is 7",
    });
  });

  it("counts a failed doc test, whose name has spaces", () => {
    const output = [
      "test src/lib.rs - add (line 5) ... FAILED",
      "",
      "failures:",
      "",
      "---- src/lib.rs - add (line 5) stdout ----",
      "Test executable failed (exit status: 101).",
      "",
      "failures:",
      "    src/lib.rs - add (line 5)",
    ].join("\n");

    const errors = parseErrors(output);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ type: "rust", message: "src/lib.rs - add (line 5)" });
  });

  it("counts a failed test that gave no reason", () => {
    const errors = parseErrors("test tests::quiet ... FAILED\n\ntest result: FAILED. 0 passed; 1 failed");

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ type: "rust", message: "tests::quiet" });
  });

  it("prefers compiler errors when both appear", () => {
    const errors = parseErrors(`${compileError}\ntest tests::it_adds ... FAILED`);

    expect(errors).toHaveLength(2);
    expect(errors[0].message).toContain("E0425");
  });

  it("leaves a passing run, which has nothing to parse, as no errors of this kind", () => {
    const output = "running 2 tests\ntest a ... ok\ntest b ... ok\n\ntest result: ok. 2 passed; 0 failed";

    expect(parseErrors(output).some((error) => error.type === "rust")).toBe(false);
  });

  it("still prefers the formats it knew before", () => {
    const output = "src/a.ts(1,1): error TS2304: Cannot find name 'x'.\nerror[E0425]: cannot find value `x`\n --> src/main.rs:4:20";

    expect(parseErrors(output)[0].type).toBe("typescript");
  });
});

describe("parseErrors with Java output", () => {
  const javac = [
    "/work/app/src/main/java/com/example/App.java:6: error: cannot find symbol",
    "        greet();",
    "        ^",
    "  symbol:   method greet()",
    "  location: class App",
    "/work/app/src/main/java/com/example/App.java:9: error: incompatible types: String cannot be converted to int",
    "        int n = \"five\";",
    "                ^",
    "2 errors",
  ].join("\n");

  it("counts each javac error, with its place and the symbol it could not find", () => {
    const errors = parseErrors(javac);

    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatchObject({
      type: "java",
      file: "/work/app/src/main/java/com/example/App.java",
      line: 6,
      message: "cannot find symbol (method greet())",
    });
    expect(errors[1]).toMatchObject({ type: "java", line: 9, message: "incompatible types: String cannot be converted to int" });
  });

  it("reads Windows paths and line endings", () => {
    const output = "C:\\work\\app\\src\\App.java:6: error: ';' expected\r\n        int x = 1\r\n                 ^\r\n1 error\r\n";

    const errors = parseErrors(output);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ type: "java", file: "C:\\work\\app\\src\\App.java", line: 6, message: "';' expected" });
  });

  const mavenCompile = [
    "[ERROR] COMPILATION ERROR : ",
    "[INFO] -------------------------------------------------------------",
    "[ERROR] /work/app/src/main/java/com/example/App.java:[6,9] cannot find symbol",
    "  symbol:   method greet()",
    "  location: class com.example.App",
    "[INFO] 1 error",
    "[INFO] -------------------------------------------------------------",
    "[ERROR] Failed to execute goal org.apache.maven.plugins:maven-compiler-plugin:3.11.0:compile (default-compile) on project app: Compilation failure",
    "[ERROR] /work/app/src/main/java/com/example/App.java:[6,9] cannot find symbol",
    "[ERROR]   symbol:   method greet()",
    "[ERROR]   location: class com.example.App",
    "[ERROR] -> [Help 1]",
  ].join("\n");

  it("counts a Maven compile error once, though Maven prints it twice", () => {
    const errors = parseErrors(mavenCompile);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      type: "java",
      file: "/work/app/src/main/java/com/example/App.java",
      line: 6,
      column: 9,
      message: "cannot find symbol (method greet())",
    });
  });

  it("does not count Maven's own failure lines", () => {
    const errors = parseErrors("[ERROR] Failed to execute goal org.apache.maven.plugins:maven-compiler-plugin:3.11.0:compile on project app: Compilation failure\n[ERROR] -> [Help 1]");

    expect(errors[0].type).toBe("unknown");
  });

  const mavenTests = [
    "[ERROR] Tests run: 2, Failures: 1, Errors: 1, Skipped: 0, Time elapsed: 0.05 s <<< FAILURE! -- in com.example.CalcTest",
    "[ERROR] com.example.CalcTest.adds -- Time elapsed: 0.02 s <<< FAILURE!",
    "org.opentest4j.AssertionFailedError: expected: <4> but was: <3>",
    "\tat com.example.CalcTest.adds(CalcTest.java:12)",
    "[ERROR] Failures: ",
    "[ERROR]   CalcTest.adds:12 expected: <4> but was: <3>",
    "[ERROR] Errors: ",
    "[ERROR]   CalcTest.boom:20 » IllegalState nope",
    "[ERROR] Tests run: 2, Failures: 1, Errors: 1, Skipped: 0",
    "[ERROR] Failed to execute goal org.apache.maven.plugins:maven-surefire-plugin:3.2.2:test (default-test) on project app: There are test failures.",
  ].join("\n");

  it("counts each failed or erroring test from Maven's summary, once", () => {
    const errors = parseErrors(mavenTests);

    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatchObject({
      type: "java",
      file: "src/test/java/CalcTest.java",
      line: 12,
      message: "CalcTest.adds: expected: <4> but was: <3>",
    });
    expect(errors[1]).toMatchObject({ type: "java", line: 20, message: "CalcTest.boom: » IllegalState nope" });
  });

  it("puts a test in a package under the folder Maven and Gradle read tests from", () => {
    const output = "[ERROR] Failures: \n[ERROR]   CalcTest.adds:12 expected: <4> but was: <3>\n".replace("CalcTest", "com.example.CalcTest");

    expect(parseErrors(output)[0].file).toBe("src/test/java/com/example/CalcTest.java");
  });

  const gradleTests = [
    "> Task :test",
    "",
    "com.example.CalcTest > adds() FAILED",
    "    org.opentest4j.AssertionFailedError: expected: <4> but was: <3> at CalcTest.java:12",
    "",
    "com.example.CalcTest > boom() FAILED",
    "    java.lang.IllegalStateException at CalcTest.java:20",
    "",
    "2 tests completed, 2 failed",
    "",
    "> Task :test FAILED",
    "",
    "FAILURE: Build failed with an exception.",
  ].join("\n");

  it("counts each failed Gradle test, with the line it names", () => {
    const errors = parseErrors(gradleTests);

    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatchObject({
      type: "java",
      file: "src/test/java/com/example/CalcTest.java",
      line: 12,
      message: "com.example.CalcTest.adds: org.opentest4j.AssertionFailedError: expected: <4> but was: <3>",
    });
    expect(errors[1]).toMatchObject({ type: "java", line: 20, message: "com.example.CalcTest.boom: java.lang.IllegalStateException" });
  });

  it("does not take Gradle's own task failures for tests", () => {
    const errors = parseErrors("> Task :test FAILED\n\nFAILURE: Build failed with an exception.\n* What went wrong:\nExecution failed for task ':test'.");

    expect(errors[0].type).toBe("unknown");
  });

  it("counts compile errors, and not the tests, when both appear", () => {
    expect(parseErrors(javac + "\n" + gradleTests).every((error) => error.message.includes("symbol") || error.message.includes("incompatible"))).toBe(true);
  });
});
