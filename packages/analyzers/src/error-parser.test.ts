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
