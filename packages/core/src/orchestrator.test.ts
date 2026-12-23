import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockDefaultProjectCommands,
  mockInvoke,
  mockRunValidationPipeline,
  mockRunRepairWorkflow,
  mockPreviewAnalysisPrompt,
  mockRunBuild,
  mockRunLint,
  mockRunTests,
} = vi.hoisted(() => ({
  mockDefaultProjectCommands: vi.fn(),
  mockInvoke: vi.fn(),
  mockPreviewAnalysisPrompt: vi.fn(),
  mockRunBuild: vi.fn(),
  mockRunLint: vi.fn(),
  mockRunTests: vi.fn(),
  mockRunValidationPipeline: vi.fn(),
  mockRunRepairWorkflow: vi.fn(),
}));

vi.mock("@bugzero/ai-provider", () => ({
  createProvider: () => ({ invoke: mockInvoke }),
}));

// Everything is real except what runs commands, so project detection still looks at the real temporary folders.
vi.mock("@bugzero/analyzers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bugzero/analyzers")>()),
  runBuild: mockRunBuild,
  runLint: mockRunLint,
  runTests: mockRunTests,
  parseErrors: () => [],
  runValidationPipeline: mockRunValidationPipeline,
  defaultProjectCommands: mockDefaultProjectCommands,
}));

vi.mock("@bugzero/agents", () => ({
  runRepairWorkflow: mockRunRepairWorkflow,
  previewAnalysisPrompt: mockPreviewAnalysisPrompt,
}));

import { orchestrate, orchestrateAndFix, REPORT_FILENAME } from "./orchestrator";

describe("orchestrateAndFix when the project already passes", () => {
  let projectDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-orchestrator-test-"));
    fs.writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "demo" }));
    mockRunValidationPipeline.mockResolvedValue({ success: true, step: "none", output: "" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  it("does not call the AI model", async () => {
    const result = await orchestrateAndFix({ cwd: projectDir });

    expect(result).toEqual({ success: true, attempts: 0, finalOutput: "" });
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(mockRunRepairWorkflow).not.toHaveBeenCalled();
  });

  it("writes a report that says nothing needed fixing, not that a repair failed", async () => {
    await orchestrateAndFix({ cwd: projectDir });

    const report = fs.readFileSync(path.join(projectDir, REPORT_FILENAME), "utf-8");
    expect(report).toContain("already passes");
    expect(report).not.toMatch(/could not|failed to repair|unresolved/i);
  });
});

// What gets sent to the model for each kind of report. The first group pins today's wording
// (so moving the templates around can't change it); the second group checks the size cap.
describe("report prompts", () => {
  let projectDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-report-prompt-test-"));
    fs.writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "demo" }));
    mockInvoke.mockResolvedValue({ content: "AI REPORT", model: "m", usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  /** The prompt sent to the model, with the random temp folder replaced so it can be compared. */
  const sentPrompt = (): string => mockInvoke.mock.calls[0][0].split(projectDir).join("<project>");
  const failing = (output: string) => ({ success: false, output });
  const passing = { success: true, output: "" };

  describe("wording", () => {
    it("hunt: asks for a diagnosis of every failing check", async () => {
      mockRunBuild.mockResolvedValue(failing("build boom"));
      mockRunLint.mockResolvedValue(passing);
      mockRunTests.mockResolvedValue(failing("2 tests failed"));

      await orchestrate({ cwd: projectDir, aiReport: true });

      expect(sentPrompt()).toMatchSnapshot();
    });

    it("rescue that could not fix the project: asks for an analysis of the unresolved errors", async () => {
      mockRunValidationPipeline.mockResolvedValue({ success: false, step: "build", output: "error TS2304: nope" });
      mockRunRepairWorkflow.mockResolvedValue({ success: false, attempts: 3, logs: "error TS2304: nope", appliedFix: null });

      await orchestrateAndFix({ cwd: projectDir, maxAttempts: 3 });

      expect(sentPrompt()).toMatchSnapshot();
    });

    it("rescue that fixed the project: asks for a summary of what was changed", async () => {
      mockRunValidationPipeline.mockResolvedValue({ success: false, step: "build", output: "error TS2304: nope" });
      mockRunRepairWorkflow.mockResolvedValue({
        success: true,
        attempts: 2,
        logs: "",
        appliedFix: {
          rootCause: "Missing import",
          explanation: "Added the import",
          patches: [
            { filePath: "src/a.ts", search: "foo()", replace: "import { foo } from './foo';\nfoo()" },
            { filePath: "src/b.ts", search: "bar", replace: "baz" },
          ],
        },
      });

      await orchestrateAndFix({ cwd: projectDir, maxAttempts: 3 });

      expect(sentPrompt()).toMatchSnapshot();
    });
  });

  describe("size cap", () => {
    // A huge failing run (thousands of test failures, a giant stack trace) must not be sent whole.
    const HUGE = "E".repeat(500_000);
    const CAP = 30_000;

    it("hunt: caps the combined logs, and still shows every failing check", async () => {
      mockRunBuild.mockResolvedValue(failing(`BUILD-START ${HUGE} BUILD-END`));
      mockRunLint.mockResolvedValue(failing(`LINT-START ${HUGE} LINT-END`));
      mockRunTests.mockResolvedValue(failing(`TEST-START ${HUGE} TEST-END`));

      await orchestrate({ cwd: projectDir, aiReport: true });

      const prompt = sentPrompt();
      expect(prompt.length).toBeLessThan(CAP);
      for (const marker of ["BUILD-START", "BUILD-END", "LINT-START", "LINT-END", "TEST-START", "TEST-END"]) {
        expect(prompt).toContain(marker);
      }
      expect(prompt).toContain("omitted");
    });

    it("rescue that could not fix the project: caps the unresolved logs", async () => {
      mockRunValidationPipeline.mockResolvedValue(failing(HUGE));
      mockRunRepairWorkflow.mockResolvedValue({ success: false, attempts: 3, logs: `FIRST ${HUGE} LAST`, appliedFix: null });

      await orchestrateAndFix({ cwd: projectDir, maxAttempts: 3 });

      const prompt = sentPrompt();
      expect(prompt.length).toBeLessThan(CAP);
      expect(prompt).toContain("FIRST");
      expect(prompt).toContain("LAST");
    });

    it("dry run: caps the logs", async () => {
      mockRunValidationPipeline.mockResolvedValue(failing(`FIRST ${HUGE} LAST`));

      await orchestrateAndFix({ cwd: projectDir, dryRun: true });

      const prompt = sentPrompt();
      expect(prompt.length).toBeLessThan(CAP);
      expect(prompt).toContain("FIRST");
      expect(prompt).toContain("LAST");
    });

    it("leaves a log that is within the cap untouched", async () => {
      const log = "error: something small\n".repeat(50);
      mockRunValidationPipeline.mockResolvedValue(failing(log));

      await orchestrateAndFix({ cwd: projectDir, dryRun: true });

      expect(sentPrompt()).toContain(log);
      expect(sentPrompt()).not.toContain("omitted");
    });
  });
});

describe("hunt and the AI report", () => {
  let projectDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-hunt-offline-test-"));
    fs.writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "demo" }));
    mockInvoke.mockResolvedValue({ content: "AI DIAGNOSIS", model: "m", usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    mockRunBuild.mockResolvedValue({ success: false, output: "error TS2304: Cannot find name 'foo'." });
    mockRunLint.mockResolvedValue({ success: true, output: "" });
    mockRunTests.mockResolvedValue({ success: false, output: "1 test failed" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const report = () => fs.readFileSync(path.join(projectDir, REPORT_FILENAME), "utf-8");

  it("never calls the AI model, even when checks fail", async () => {
    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("still writes a report with the status of each check and the raw logs", async () => {
    const result = await orchestrate({ cwd: projectDir, aiReport: false });

    expect(result.build.success).toBe(false);
    const text = report();
    expect(text).toContain("Build:");
    expect(text).toContain("Cannot find name 'foo'");
    expect(text).toContain("1 test failed");
  });

  it("says no AI model was asked, not that an AI call failed", async () => {
    await orchestrate({ cwd: projectDir, aiReport: false });

    const text = report();
    expect(text).toMatch(/no AI model was asked/i);
    expect(text).not.toMatch(/AI call failed/i);
  });

  const configure = (config: unknown) => fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify(config));

  it("calls no AI model by default, and the report says how to ask for a diagnosis", async () => {
    await orchestrate({ cwd: projectDir });

    expect(mockInvoke).not.toHaveBeenCalled();
    expect(report()).toContain("bugzero hunt --ai-report");
    expect(report()).toContain("Cannot find name 'foo'");
  });

  it('calls the AI when .bugzerorc has "aiReport": true', async () => {
    configure({ aiReport: true });

    await orchestrate({ cwd: projectDir });

    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(report()).toContain("AI DIAGNOSIS");
  });

  it("lets aiReport: false beat .bugzerorc", async () => {
    configure({ aiReport: true });

    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("refuses a .bugzerorc value that is not true or false, without calling a model", async () => {
    configure({ aiReport: "yes" });

    await expect(orchestrate({ cwd: projectDir })).rejects.toThrow("aiReport in .bugzerorc must be true or false");
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("calls the AI when asked to", async () => {
    await orchestrate({ cwd: projectDir, aiReport: true });

    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(report()).toContain("AI DIAGNOSIS");
  });
});

describe("rescue with printPrompt", () => {
  let projectDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-print-prompt-test-"));
    fs.writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "demo" }));
    mockPreviewAnalysisPrompt.mockReturnValue("THE EXACT PROMPT");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const reportExists = () => fs.existsSync(path.join(projectDir, REPORT_FILENAME));

  it("returns the first prompt for a failing project, and sends and writes nothing", async () => {
    mockRunValidationPipeline.mockResolvedValue({ success: false, step: "build", output: "error TS2304: nope" });

    const result = await orchestrateAndFix({ cwd: projectDir, printPrompt: true });

    expect(result.promptPreview).toBe("THE EXACT PROMPT");
    expect(mockPreviewAnalysisPrompt).toHaveBeenCalledWith(projectDir, "error TS2304: nope", { toolRequests: 0 });
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(mockRunRepairWorkflow).not.toHaveBeenCalled();
    expect(reportExists()).toBe(false);
  });

  it("has nothing to show for a project that already passes, and writes nothing", async () => {
    mockRunValidationPipeline.mockResolvedValue({ success: true, step: "none", output: "" });

    const result = await orchestrateAndFix({ cwd: projectDir, printPrompt: true });

    expect(result).toMatchObject({ success: true, attempts: 0 });
    expect(result.promptPreview).toBeUndefined();
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(reportExists()).toBe(false);
  });

  it("takes precedence over --dry-run, which would otherwise ask the AI for a report", async () => {
    mockRunValidationPipeline.mockResolvedValue({ success: false, step: "build", output: "boom" });

    const result = await orchestrateAndFix({ cwd: projectDir, printPrompt: true, dryRun: true });

    expect(result.promptPreview).toBe("THE EXACT PROMPT");
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(reportExists()).toBe(false);
  });

  it("does not preview anything on a normal run", async () => {
    mockRunValidationPipeline.mockResolvedValue({ success: false, step: "build", output: "boom" });
    mockRunRepairWorkflow.mockResolvedValue({ success: false, attempts: 1, logs: "boom", appliedFix: null });
    mockInvoke.mockResolvedValue({ content: "r", model: "m", usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });

    const result = await orchestrateAndFix({ cwd: projectDir });

    expect(result.promptPreview).toBeUndefined();
    expect(mockPreviewAnalysisPrompt).not.toHaveBeenCalled();
    expect(mockRunRepairWorkflow).toHaveBeenCalledTimes(1);
  });
});

describe("rescue with an approval handler", () => {
  let projectDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-approve-test-"));
    fs.writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "demo" }));
    mockRunValidationPipeline.mockResolvedValue({ success: false, step: "build", output: "error TS2304: nope" });
    mockInvoke.mockResolvedValue({ content: "r", model: "m", usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  it("gives the handler to the repair loop", async () => {
    const approve = vi.fn();
    mockRunRepairWorkflow.mockResolvedValue({ success: true, attempts: 1, logs: "", appliedFix: null, declinedFixes: 0 });

    await orchestrateAndFix({ cwd: projectDir, approve });

    expect(mockRunRepairWorkflow).toHaveBeenCalledWith(expect.objectContaining({ approve }));
  });

  it("says so when every proposed fix was declined, rather than blaming the attempt limit", async () => {
    mockRunRepairWorkflow.mockResolvedValue({ success: false, attempts: 3, logs: "x", appliedFix: null, declinedFixes: 3 });

    const result = await orchestrateAndFix({ cwd: projectDir, maxAttempts: 3, approve: vi.fn() });

    expect(result.success).toBe(false);
    expect(result.declinedFixes).toBe(3);
    expect(result.error).toMatch(/declined 3 proposed fixes/i);
    expect(result.error).toMatch(/nothing was changed/i);
  });

  it("mentions declined fixes alongside the attempt limit when some other fix was applied", async () => {
    mockRunRepairWorkflow.mockResolvedValue({
      success: false,
      attempts: 3,
      logs: "x",
      appliedFix: { rootCause: "r", explanation: "e", patches: [{ filePath: "a.ts", search: "a", replace: "b" }] },
      declinedFixes: 1,
    });

    const result = await orchestrateAndFix({ cwd: projectDir, maxAttempts: 3, approve: vi.fn() });

    expect(result.error).toMatch(/Max attempts \(3\) reached/);
    expect(result.error).toMatch(/declined 1 proposed fix\b/i);
  });

  it("keeps the usual message when nothing was declined", async () => {
    mockRunRepairWorkflow.mockResolvedValue({ success: false, attempts: 3, logs: "x", appliedFix: null, declinedFixes: 0 });

    const result = await orchestrateAndFix({ cwd: projectDir, maxAttempts: 3 });

    expect(result.error).toBe("Max attempts (3) reached without a successful build.");
    expect(result.declinedFixes).toBeUndefined();
  });
});

describe("rescue with a token budget", () => {
  let projectDir: string;

  const fix = { rootCause: "cause", explanation: "why", patches: [{ filePath: "a.ts", search: "x", replace: "y" }] };
  const loopResult = (overrides: Record<string, unknown> = {}) => ({
    success: true,
    attempts: 1,
    logs: "",
    appliedFix: fix,
    declinedFixes: 0,
    promptTokens: 3000,
    completionTokens: 1000,
    modelUsed: "m",
    ...overrides,
  });
  const reply = (extra: Record<string, unknown> = {}) => ({
    content: "# AI report",
    model: "m",
    usage: { prompt_tokens: 500, completion_tokens: 200, total_tokens: 700 },
    ...extra,
  });
  const report = () => fs.readFileSync(path.join(projectDir, REPORT_FILENAME), "utf8");

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-budget-test-"));
    fs.writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "demo" }));
    mockRunValidationPipeline.mockResolvedValue({ success: false, step: "build", output: "build broke" });
    mockInvoke.mockResolvedValue(reply());
    mockRunRepairWorkflow.mockResolvedValue(loopResult());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  it("has no limit by default, and the report says nothing about a budget", async () => {
    const result = await orchestrateAndFix({ cwd: projectDir });

    expect(mockRunRepairWorkflow.mock.calls[0][0].maxTokens).toBeUndefined();
    expect(mockInvoke.mock.calls[0][1].maxTokens).toBeUndefined();
    expect(result.tokenBudget).toBeUndefined();
    expect(report()).not.toContain("Token budget");
  });

  it("gives the repair loop the budget from .bugzerorc, which the option beats", async () => {
    fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify({ maxTokens: 40_000 }));

    await orchestrateAndFix({ cwd: projectDir });
    await orchestrateAndFix({ cwd: projectDir, maxTokens: 90_000 });
    await orchestrateAndFix({ cwd: projectDir, maxTokens: 0 });

    expect(mockRunRepairWorkflow.mock.calls.map((call) => call[0].maxTokens)).toEqual([40_000, 90_000, undefined]);
  });

  it("rejects a bad maxTokens in .bugzerorc before running anything", async () => {
    fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify({ maxTokens: "lots" }));

    await expect(orchestrateAndFix({ cwd: projectDir })).rejects.toThrow("maxTokens in .bugzerorc must be a whole number");
    expect(mockRunValidationPipeline).not.toHaveBeenCalled();
  });

  it("limits the report request to what is left, and counts it in the total", async () => {
    const result = await orchestrateAndFix({ cwd: projectDir, maxTokens: 10_000 });

    const [prompt, options] = mockInvoke.mock.calls[0];
    expect(options.maxTokens).toBe(10_000 - 4000 - Math.ceil(prompt.length / 4));
    expect(result.tokenBudget).toEqual({ limit: 10_000, used: 4700, estimated: false });
    // The fix attempts' own numbers stay what they were
    expect(result.promptTokens).toBe(3000);
    expect(result.completionTokens).toBe(1000);
    expect(report()).toContain("# AI report");
    expect(report()).toContain("4700 of 10000 tokens used");
  });

  it.each([
    ["a fix that worked", {}, "Fixed successfully"],
    ["a repair that failed", { success: false, appliedFix: null, logs: "still broke" }, "Could not repair"],
  ])("writes the report itself, without the AI, when there is no room left after %s", async (_name, overrides, status) => {
    mockRunRepairWorkflow.mockResolvedValue(loopResult({ promptTokens: 9000, completionTokens: 900, ...overrides }));

    const result = await orchestrateAndFix({ cwd: projectDir, maxTokens: 10_000 });

    expect(mockInvoke).not.toHaveBeenCalled();
    expect(report()).toContain(status);
    expect(report()).toContain("The AI did not write this report");
    expect(report()).toContain("token budget of 10000");
    expect(report()).toContain("9900 of 10000 tokens used");
    expect(result.tokenBudget?.used).toBe(9900);
  });

  it("explains a run stopped by the budget", async () => {
    mockRunRepairWorkflow.mockResolvedValue(
      loopResult({
        success: false,
        appliedFix: null,
        logs: "still broke",
        budgetStop: "The token budget of 10000 does not leave enough for the next AI request.",
      })
    );

    const result = await orchestrateAndFix({ cwd: projectDir, maxTokens: 10_000, maxAttempts: 5 });

    expect(result.stoppedEarly).toBe("token-budget");
    expect(result.error).toContain("Stopped: The token budget of 10000");
    expect(result.error).toContain("--max-tokens");
    expect(result.error).not.toContain("Max attempts");
  });

  it("marks the total as including estimates when the loop or the report had to estimate", async () => {
    mockInvoke.mockResolvedValue(reply({ usage: undefined }));

    const result = await orchestrateAndFix({ cwd: projectDir, maxTokens: 20_000 });

    expect(result.tokenBudget?.estimated).toBe(true);
    expect(result.tokenBudget?.used).toBeGreaterThan(4000);
    expect(report()).toContain("includes estimates");
  });

  it("notes a report that was cut off, and writes its own when the reply came back empty", async () => {
    mockInvoke.mockResolvedValue(reply({ content: "# Half a repo", truncated: true }));
    await orchestrateAndFix({ cwd: projectDir, maxTokens: 10_000 });
    expect(report()).toContain("# Half a repo");
    expect(report()).toContain("cut off");

    mockInvoke.mockResolvedValue(reply({ content: "", truncated: true }));
    const result = await orchestrateAndFix({ cwd: projectDir, maxTokens: 10_000 });
    expect(report()).toContain("Fixed successfully");
    expect(report()).toContain("empty reply");
    expect(result.tokenBudget?.used).toBe(4700);
  });

  it("applies the budget to a dry run's one request", async () => {
    const allowed = await orchestrateAndFix({ cwd: projectDir, dryRun: true, maxTokens: 10_000 });
    expect(mockInvoke.mock.calls[0][1].maxTokens).toBeGreaterThan(0);
    expect(allowed.tokenBudget).toEqual({ limit: 10_000, used: 700, estimated: false });

    mockInvoke.mockClear();
    const refused = await orchestrateAndFix({ cwd: projectDir, dryRun: true, maxTokens: 100 });
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(refused.tokenBudget).toEqual({ limit: 100, used: 0, estimated: false });
    expect(report()).toContain("token budget of 100");
    expect(report()).toContain("build broke");
  });
});

describe("rescue stopping early when attempts make no progress", () => {
  let projectDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-patience-test-"));
    fs.writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "demo" }));
    mockRunValidationPipeline.mockResolvedValue({ success: false, step: "lint", output: "error" });
    mockInvoke.mockResolvedValue({ content: "r", model: "m", usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    mockRunRepairWorkflow.mockResolvedValue({ success: false, attempts: 2, logs: "x", appliedFix: null, declinedFixes: 0 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const patienceGiven = () => mockRunRepairWorkflow.mock.calls[0][0].patience;

  it("uses a patience of 2 and tells the loop which step failed first", async () => {
    await orchestrateAndFix({ cwd: projectDir });

    expect(patienceGiven()).toBe(2);
    expect(mockRunRepairWorkflow).toHaveBeenCalledWith(expect.objectContaining({ initialStep: "lint" }));
  });

  it("takes patience from .bugzerorc", async () => {
    fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify({ patience: 4 }));

    await orchestrateAndFix({ cwd: projectDir });

    expect(patienceGiven()).toBe(4);
  });

  it("lets the option beat .bugzerorc, and 0 turns it off", async () => {
    fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify({ patience: 4 }));

    await orchestrateAndFix({ cwd: projectDir, patience: 0 });

    expect(patienceGiven()).toBe(0);
  });

  it("rejects a bad patience in .bugzerorc before running anything", async () => {
    fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify({ patience: "soon" }));

    await expect(orchestrateAndFix({ cwd: projectDir })).rejects.toThrow("patience in .bugzerorc must be a whole number");
    expect(mockRunValidationPipeline).not.toHaveBeenCalled();
  });

  it("explains an early stop, instead of saying max attempts were reached", async () => {
    mockRunRepairWorkflow.mockResolvedValue({
      success: false,
      attempts: 2,
      logs: "x",
      appliedFix: null,
      declinedFixes: 0,
      stoppedForNoProgress: true,
    });

    const result = await orchestrateAndFix({ cwd: projectDir, maxAttempts: 5 });

    expect(result.stoppedEarly).toBe("no-progress");
    expect(result.attempts).toBe(2);
    expect(result.error).toContain("Stopped early: 2 attempts in a row made no progress");
    expect(result.error).toContain("--patience 0");
    expect(result.error).not.toContain("Max attempts");
  });

  it("re-runs only the failing tests by default, and .bugzerorc or the option can turn that off", async () => {
    await orchestrateAndFix({ cwd: projectDir });
    expect(mockRunRepairWorkflow.mock.calls[0][0].focusTests).toBe(true);

    fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify({ focusTests: false }));
    await orchestrateAndFix({ cwd: projectDir });
    expect(mockRunRepairWorkflow.mock.calls[1][0].focusTests).toBe(false);

    await orchestrateAndFix({ cwd: projectDir, focusTests: true });
    expect(mockRunRepairWorkflow.mock.calls[2][0].focusTests).toBe(true);
  });

  it("rejects a bad focusTests in .bugzerorc before running anything", async () => {
    fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify({ focusTests: "sometimes" }));

    await expect(orchestrateAndFix({ cwd: projectDir })).rejects.toThrow("focusTests in .bugzerorc must be true or false");
    expect(mockRunValidationPipeline).not.toHaveBeenCalled();
  });

  it("does not report an early stop when the run simply used all its attempts", async () => {
    const result = await orchestrateAndFix({ cwd: projectDir, maxAttempts: 2 });

    expect(result.stoppedEarly).toBeUndefined();
    expect(result.error).toBe("Max attempts (2) reached without a successful build.");
  });
});

describe("rescue with tools", () => {
  let projectDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-tools-option-test-"));
    fs.writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "demo" }));
    mockRunValidationPipeline.mockResolvedValue({ success: false, step: "build", output: "error: broken" });
    mockRunRepairWorkflow.mockResolvedValue({ success: true, attempts: 1, logs: "", promptTokens: 0, completionTokens: 0 });
    mockInvoke.mockResolvedValue({ content: "AI REPORT", model: "m" });
    mockPreviewAnalysisPrompt.mockReturnValue("PROMPT");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const configure = (config: object) => fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify(config));
  const logged = () => vi.mocked(console.log).mock.calls.flat().join("\n");
  const repairInput = () => mockRunRepairWorkflow.mock.calls[0][0];

  it("are off by default", async () => {
    await orchestrateAndFix({ cwd: projectDir });

    expect(repairInput().tools).toBe(false);
    expect(logged()).not.toContain("Tools on");
  });

  it("are passed to the repair when asked for, and announced", async () => {
    await orchestrateAndFix({ cwd: projectDir, tools: true });

    expect(repairInput()).toMatchObject({ tools: true, maxToolRequests: 3 });
    expect(logged()).toContain("Tools on");
    expect(logged()).toContain("up to 3 requests per attempt");
  });

  it("can be turned on and sized in .bugzerorc", async () => {
    configure({ tools: true, maxToolRequests: 6 });

    await orchestrateAndFix({ cwd: projectDir });

    expect(repairInput()).toMatchObject({ tools: true, maxToolRequests: 6 });
  });

  it("can be turned off for one run although .bugzerorc turns them on", async () => {
    configure({ tools: true });

    await orchestrateAndFix({ cwd: projectDir, tools: false });

    expect(repairInput().tools).toBe(false);
  });

  it("says that a request limit does nothing while they are off", async () => {
    await orchestrateAndFix({ cwd: projectDir, maxToolRequests: 5 });

    expect(logged()).toContain("--max-tool-requests has no effect");
  });

  it("rejects a bad setting before running anything", async () => {
    configure({ tools: "yes" });

    await expect(orchestrateAndFix({ cwd: projectDir })).rejects.toThrow("tools in .bugzerorc");
    expect(mockRunValidationPipeline).not.toHaveBeenCalled();
  });

  it.each([
    [true, 3],
    [false, 0],
  ])("previews the prompt that would really be sent (tools %s)", async (tools, toolRequests) => {
    await orchestrateAndFix({ cwd: projectDir, printPrompt: true, tools });

    expect(mockPreviewAnalysisPrompt).toHaveBeenCalledWith(projectDir, "error: broken", { toolRequests });
  });

  it("are not used by a dry run, which proposes no fix", async () => {
    await orchestrateAndFix({ cwd: projectDir, dryRun: true, tools: true });

    expect(mockRunRepairWorkflow).not.toHaveBeenCalled();
    expect(logged()).not.toContain("Tools on");
  });
});

describe("rescue with a triage model", () => {
  let projectDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-triage-option-test-"));
    fs.writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "demo" }));
    mockRunValidationPipeline.mockResolvedValue({ success: false, step: "build", output: "error: broken" });
    mockRunRepairWorkflow.mockResolvedValue({ success: true, attempts: 1, logs: "", promptTokens: 0, completionTokens: 0 });
    mockInvoke.mockResolvedValue({ content: "AI REPORT", model: "m" });
    mockPreviewAnalysisPrompt.mockReturnValue("PROMPT");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const configure = (config: object) => fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify(config));
  const logged = () => vi.mocked(console.log).mock.calls.flat().join("\n");
  const repairInput = () => mockRunRepairWorkflow.mock.calls[0][0];

  it("is off by default", async () => {
    await orchestrateAndFix({ cwd: projectDir });

    expect(repairInput().triageModel).toBeUndefined();
    expect(logged()).not.toContain("Triage");
  });

  it("is passed to the repair when named, and announced with what it is sent", async () => {
    await orchestrateAndFix({ cwd: projectDir, triageModel: "gemini-2.5-flash" });

    expect(repairInput().triageModel).toBe("gemini-2.5-flash");
    expect(logged()).toContain("Triage on: gemini-2.5-flash");
    expect(logged()).toContain("the names of the files");
  });

  it("can be set in .bugzerorc, and the flag wins", async () => {
    configure({ triageModel: "gpt-4o-mini" });

    await orchestrateAndFix({ cwd: projectDir });
    expect(repairInput().triageModel).toBe("gpt-4o-mini");

    mockRunRepairWorkflow.mockClear();
    await orchestrateAndFix({ cwd: projectDir, triageModel: "ollama/llama3.2" });
    expect(repairInput().triageModel).toBe("ollama/llama3.2");
  });

  it("rejects a bad setting before running anything", async () => {
    configure({ triageModel: 5 });

    await expect(orchestrateAndFix({ cwd: projectDir })).rejects.toThrow("triageModel in .bugzerorc must be a model name");
    expect(mockRunValidationPipeline).not.toHaveBeenCalled();
  });

  it("is not used by --print-prompt, which says so and shows every file", async () => {
    await orchestrateAndFix({ cwd: projectDir, printPrompt: true, triageModel: "gemini-2.5-flash" });

    expect(mockRunRepairWorkflow).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(logged()).toContain("--print-prompt calls no model");
    expect(mockPreviewAnalysisPrompt).toHaveBeenCalledWith(projectDir, "error: broken", { toolRequests: 0 });
  });

  it("is not used by a dry run, which proposes no fix", async () => {
    await orchestrateAndFix({ cwd: projectDir, dryRun: true, triageModel: "gemini-2.5-flash" });

    expect(mockRunRepairWorkflow).not.toHaveBeenCalled();
    expect(logged()).not.toContain("Triage on");
  });
});

describe("custom commands", () => {
  let projectDir: string;
  const passed = { success: true, output: "" };
  const commands = { build: "make", lint: false };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-commands-option-test-"));
    fs.writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "demo" }));
    mockRunValidationPipeline.mockResolvedValue({ success: false, step: "build", output: "error: broken" });
    mockRunRepairWorkflow.mockResolvedValue({ success: true, attempts: 1, logs: "", promptTokens: 0, completionTokens: 0 });
    mockInvoke.mockResolvedValue({ content: "AI REPORT", model: "m" });
    mockRunBuild.mockResolvedValue(passed);
    mockRunLint.mockResolvedValue({ success: true, output: "", skipped: true, disabled: true });
    mockRunTests.mockResolvedValue({ success: true, output: "", skipped: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const configure = (config: object) => fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify(config));
  const logged = () => vi.mocked(console.log).mock.calls.flat().join("\n");

  it("are used for the first check and by the repair", async () => {
    configure({ commands });

    await orchestrateAndFix({ cwd: projectDir, timeoutSeconds: 5 });

    expect(mockRunValidationPipeline).toHaveBeenCalledWith(projectDir, { timeoutMs: 5000, commands });
    expect(mockRunRepairWorkflow.mock.calls[0][0].commands).toEqual(commands);
  });

  it("are used by hunt for each step", async () => {
    configure({ commands });

    await orchestrate({ cwd: projectDir, aiReport: false });

    for (const run of [mockRunBuild, mockRunLint, mockRunTests]) {
      expect(run).toHaveBeenCalledWith(projectDir, { timeoutMs: undefined, commands });
    }
  });

  it.each(["hunt", "rescue"])("are announced by %s", async (command) => {
    configure({ commands });

    if (command === "hunt") await orchestrate({ cwd: projectDir, aiReport: false });
    else await orchestrateAndFix({ cwd: projectDir });

    expect(logged()).toContain("Commands from .bugzerorc: build: make | lint: off");
  });

  it("are not mentioned when there are none", async () => {
    await orchestrateAndFix({ cwd: projectDir });

    expect(logged()).not.toContain("Commands from .bugzerorc");
  });

  it("are reported by hunt as turned off, which is not the same as having no script", async () => {
    configure({ commands });

    await orchestrate({ cwd: projectDir, aiReport: false });

    const report = fs.readFileSync(path.join(projectDir, REPORT_FILENAME), "utf-8");
    expect(report).toContain("**Lint:** ⏭️ Skipped (turned off in .bugzerorc)");
    expect(report).toContain("**Test:** ⏭️ Skipped (no script defined)");
  });

  it.each(["hunt", "rescue"])("stop %s before anything runs when they are wrong", async (command) => {
    configure({ commands: { tests: "jest" } });
    const run = command === "hunt" ? orchestrate({ cwd: projectDir }) : orchestrateAndFix({ cwd: projectDir });

    await expect(run).rejects.toThrow("is not a step");
    expect(mockRunBuild).not.toHaveBeenCalled();
    expect(mockRunValidationPipeline).not.toHaveBeenCalled();
  });
});

describe("settings kept in another folder (a package of a monorepo)", () => {
  let rootDir: string;
  let packageDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-settings-dir-test-"));
    packageDir = path.join(rootDir, "packages", "a");
    fs.mkdirSync(packageDir, { recursive: true });
    fs.writeFileSync(path.join(packageDir, "package.json"), JSON.stringify({ name: "a" }));
    mockRunValidationPipeline.mockResolvedValue({ success: false, step: "build", output: "error: broken" });
    mockRunRepairWorkflow.mockResolvedValue({ success: true, attempts: 1, logs: "", promptTokens: 0, completionTokens: 0 });
    mockInvoke.mockResolvedValue({ content: "AI REPORT", model: "m" });
    mockPreviewAnalysisPrompt.mockReturnValue("PROMPT");
    mockRunBuild.mockResolvedValue({ success: true, output: "" });
    mockRunLint.mockResolvedValue({ success: true, output: "" });
    mockRunTests.mockResolvedValue({ success: true, output: "" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  const rootSettings = (config: object) => fs.writeFileSync(path.join(rootDir, ".bugzerorc"), JSON.stringify(config));

  it("rescue reads its settings there, and passes the folder on so the model and protect list come from it too", async () => {
    rootSettings({ tools: true, maxToolRequests: 7, commands: { build: "make" } });

    await orchestrateAndFix({ cwd: packageDir, settingsDir: rootDir });

    expect(mockRunRepairWorkflow.mock.calls[0][0]).toMatchObject({ cwd: packageDir, settingsDir: rootDir, tools: true, maxToolRequests: 7 });
    expect(mockRunValidationPipeline).toHaveBeenCalledWith(packageDir, { timeoutMs: undefined, commands: { build: "make" } });
  });

  it("rescue asks the model for its report using the settings folder, so the right model answers", async () => {
    rootSettings({});

    await orchestrateAndFix({ cwd: packageDir, settingsDir: rootDir });

    expect(mockInvoke).toHaveBeenCalled();
    for (const call of mockInvoke.mock.calls) expect(call[1].cwd).toBe(rootDir);
  });

  it("hunt reads its commands there, runs them in the package, and writes the report in the package", async () => {
    rootSettings({ commands: { build: "make", lint: false } });

    await orchestrate({ cwd: packageDir, settingsDir: rootDir, aiReport: false });

    expect(mockRunBuild).toHaveBeenCalledWith(packageDir, { timeoutMs: undefined, commands: { build: "make", lint: false } });
    expect(fs.existsSync(path.join(packageDir, REPORT_FILENAME))).toBe(true);
    expect(fs.existsSync(path.join(rootDir, REPORT_FILENAME))).toBe(false);
  });

  it("--print-prompt previews the prompt with the settings folder", async () => {
    rootSettings({});

    await orchestrateAndFix({ cwd: packageDir, settingsDir: rootDir, printPrompt: true });

    expect(mockPreviewAnalysisPrompt).toHaveBeenCalledWith(packageDir, "error: broken", { toolRequests: 0, settingsDir: rootDir });
  });

  it("hunt with quiet runs the checks and gives back their results, with no report, no model and no announcement", async () => {
    rootSettings({ commands: { build: "make", lint: false } });
    mockRunBuild.mockResolvedValue({ success: false, output: "error: broken" });

    const results = await orchestrate({ cwd: packageDir, settingsDir: rootDir, quiet: true });

    expect(results.build).toEqual({ success: false, output: "error: broken" });
    expect(mockRunBuild).toHaveBeenCalledWith(packageDir, { timeoutMs: undefined, commands: { build: "make", lint: false } });
    expect(fs.existsSync(path.join(packageDir, REPORT_FILENAME))).toBe(false);
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(vi.mocked(console.log).mock.calls.flat().join("\n")).not.toContain("Commands from .bugzerorc");
  });

  it("hunt with quiet still stops, naming the file, when the settings cannot be used", async () => {
    fs.writeFileSync(path.join(rootDir, ".bugzerorc"), "{ not json");

    await expect(orchestrate({ cwd: packageDir, settingsDir: rootDir, quiet: true })).rejects.toThrow("is not valid JSON");
  });

  it("changes nothing when no other folder is named", async () => {
    fs.writeFileSync(path.join(packageDir, ".bugzerorc"), JSON.stringify({ tools: true }));

    await orchestrateAndFix({ cwd: packageDir });

    expect(mockRunRepairWorkflow.mock.calls[0][0]).toMatchObject({ settingsDir: packageDir, tools: true });
    for (const call of mockInvoke.mock.calls) expect(call[1].cwd).toBe(packageDir);
  });

  it("stops before anything runs when the settings there cannot be used", async () => {
    fs.writeFileSync(path.join(rootDir, ".bugzerorc"), "{ not json");

    await expect(orchestrateAndFix({ cwd: packageDir, settingsDir: rootDir })).rejects.toThrow("is not valid JSON");
    expect(mockRunValidationPipeline).not.toHaveBeenCalled();
  });
});

describe("a settings file that cannot be used", () => {
  let projectDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-broken-config-test-"));
    fs.writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "demo" }));
    fs.writeFileSync(path.join(projectDir, ".bugzerorc"), '{ "protect": ["a.txt"], }');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  it.each([
    ["hunt --ai-report", () => orchestrate({ cwd: projectDir, aiReport: true })],
    ["rescue", () => orchestrateAndFix({ cwd: projectDir })],
    ["rescue --dry-run", () => orchestrateAndFix({ cwd: projectDir, dryRun: true })],
    ["rescue --print-prompt", () => orchestrateAndFix({ cwd: projectDir, printPrompt: true })],
  ])("stops %s before anything runs or is sent", async (_name, run) => {
    await expect(run()).rejects.toThrow("is not valid JSON");

    for (const mock of [mockRunBuild, mockRunLint, mockRunTests, mockRunValidationPipeline, mockRunRepairWorkflow, mockInvoke]) {
      expect(mock).not.toHaveBeenCalled();
    }
    expect(fs.existsSync(path.join(projectDir, REPORT_FILENAME))).toBe(false);
  });
});

describe("a folder with no package.json", () => {
  let projectDir: string;
  const passed = { success: true, output: "" };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-no-package-test-"));
    mockRunBuild.mockResolvedValue(passed);
    mockRunLint.mockResolvedValue({ ...passed, skipped: true, noCommand: true });
    mockRunTests.mockResolvedValue({ ...passed, skipped: true, noCommand: true });
    mockRunValidationPipeline.mockResolvedValue({ success: true, step: "none", output: "" });
    mockRunRepairWorkflow.mockResolvedValue({ success: true, attempts: 1, logs: "", promptTokens: 0, completionTokens: 0 });
    mockInvoke.mockResolvedValue({ content: "AI REPORT", model: "m" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const configure = (config: object) => fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify(config));

  it.each([
    ["hunt --ai-report", () => orchestrate({ cwd: projectDir, aiReport: true })],
    ["rescue", () => orchestrateAndFix({ cwd: projectDir })],
  ])("is refused by %s without commands, naming both ways forward", async (_name, run) => {
    await expect(run()).rejects.toThrow("No package.json found");
    await expect(run()).rejects.toThrow('"commands" in .bugzerorc');
    expect(mockRunBuild).not.toHaveBeenCalled();
    expect(mockRunValidationPipeline).not.toHaveBeenCalled();
  });

  it("is refused when every command is turned off", async () => {
    configure({ commands: { build: false, lint: false, test: false } });

    await expect(orchestrate({ cwd: projectDir })).rejects.toThrow("No package.json found");
  });

  it("is checked by hunt once a command is set", async () => {
    configure({ commands: { build: "make" } });

    const { build, lint } = await orchestrate({ cwd: projectDir, aiReport: false });

    expect(build.success).toBe(true);
    expect(lint).toMatchObject({ skipped: true, noCommand: true });
    expect(mockRunBuild).toHaveBeenCalledWith(projectDir, { timeoutMs: undefined, commands: { build: "make" } });
  });

  it("is reported by hunt with steps that have no command, not steps that have no script", async () => {
    configure({ commands: { build: "make" } });

    await orchestrate({ cwd: projectDir, aiReport: false });

    const report = fs.readFileSync(path.join(projectDir, REPORT_FILENAME), "utf-8");
    expect(report).toContain("**Lint:** ⏭️ Skipped (no command set)");
    expect(report).not.toContain("no script defined");
  });

  it("is repaired by rescue once a command is set", async () => {
    configure({ commands: { build: "make" } });
    mockRunValidationPipeline.mockResolvedValue({ success: false, step: "build", output: "error: broken" });

    const result = await orchestrateAndFix({ cwd: projectDir });

    expect(result.success).toBe(true);
    expect(mockRunRepairWorkflow.mock.calls[0][0].commands).toEqual({ build: "make" });
  });

  it("is not announced as a command list before it is accepted", async () => {
    configure({ commands: { build: false } });

    await expect(orchestrate({ cwd: projectDir })).rejects.toThrow();

    expect(vi.mocked(console.log).mock.calls.flat().join(" ")).not.toContain("Commands from .bugzerorc");
  });
});

describe("a Python project", () => {
  let projectDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-python-project-test-"));
    fs.writeFileSync(path.join(projectDir, "pytest.ini"), "[pytest]\n");
    // As the real one answers: a default for a folder that is not a Node.js project (pytest itself is not needed here).
    mockDefaultProjectCommands.mockImplementation((cwd: string) =>
      fs.existsSync(path.join(cwd, "package.json")) ? undefined : { kind: "Python", commands: { test: "python -m pytest" } }
    );
    mockRunBuild.mockResolvedValue({ success: true, output: "", skipped: true, noCommand: true });
    mockRunLint.mockResolvedValue({ success: true, output: "", skipped: true, noCommand: true });
    mockRunTests.mockResolvedValue({ success: true, output: "" });
    mockRunValidationPipeline.mockResolvedValue({ success: true, step: "none", output: "" });
    mockRunRepairWorkflow.mockResolvedValue({ success: true, attempts: 1, logs: "", promptTokens: 0, completionTokens: 0 });
    mockInvoke.mockResolvedValue({ content: "AI REPORT", model: "m" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const configure = (config: object) => fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify(config));
  const logged = () => vi.mocked(console.log).mock.calls.flat().join("\n");
  const testCommand = () => mockRunTests.mock.calls[0][1].commands?.test;

  it("is checked by hunt with pytest, with no settings at all", async () => {
    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(testCommand()).toMatch(/ -m pytest$/);
    expect(logged()).toContain("Python project: running tests with python -m pytest");
  });

  it("is repaired by rescue with pytest, in the first check and in the repair", async () => {
    mockRunValidationPipeline.mockResolvedValue({ success: false, step: "test", output: "FAILED tests/test_a.py::test_a" });

    await orchestrateAndFix({ cwd: projectDir });

    expect(mockRunValidationPipeline.mock.calls[0][1].commands.test).toMatch(/ -m pytest$/);
    expect(mockRunRepairWorkflow.mock.calls[0][0].commands.test).toMatch(/ -m pytest$/);
  });

  it("takes your own command over the default, and keeps the default for steps you did not set", async () => {
    configure({ commands: { build: "mypy ." } });

    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(mockRunBuild.mock.calls[0][1].commands).toMatchObject({ build: "mypy ." });
    expect(testCommand()).toMatch(/ -m pytest$/);
  });

  it("takes your own test command over the default", async () => {
    configure({ commands: { test: "tox" } });

    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(testCommand()).toBe("tox");
    expect(logged()).not.toContain("Python project");
  });

  it("does not look for a default at all when you set every step it could provide", async () => {
    configure({ commands: { build: "mypy .", test: "tox" } });

    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(mockDefaultProjectCommands).not.toHaveBeenCalled();
  });

  it("looks only for the steps you left unset", async () => {
    configure({ commands: { test: "tox" } });

    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(mockDefaultProjectCommands).toHaveBeenCalledWith(projectDir, { steps: ["build"] });
  });

  it("is not tested at all when you turn the test step off", async () => {
    configure({ commands: { test: false, build: "mypy ." } });

    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(testCommand()).toBe(false);
  });

  it("leaves a Node.js project that has a Python file alone", async () => {
    fs.writeFileSync(path.join(projectDir, "package.json"), "{}");

    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(mockRunTests.mock.calls[0][1].commands).toBeUndefined();
    expect(logged()).not.toContain("Python project");
  });
});

describe("a Go project", () => {
  let projectDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-go-project-test-"));
    fs.writeFileSync(path.join(projectDir, "go.mod"), "module example.com/hello\n");
    mockDefaultProjectCommands.mockReturnValue({ kind: "Go", commands: { build: "go build ./...", test: "go test ./..." } });
    mockRunBuild.mockResolvedValue({ success: true, output: "" });
    mockRunLint.mockResolvedValue({ success: true, output: "", skipped: true, noCommand: true });
    mockRunTests.mockResolvedValue({ success: true, output: "" });
    mockInvoke.mockResolvedValue({ content: "AI REPORT", model: "m" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const configure = (config: object) => fs.writeFileSync(path.join(projectDir, ".bugzerorc"), JSON.stringify(config));
  const logged = () => vi.mocked(console.log).mock.calls.flat().join("\n");

  it("is built and tested by hunt with no settings, and says so", async () => {
    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(mockRunBuild.mock.calls[0][1].commands).toEqual({ build: "go build ./...", test: "go test ./..." });
    expect(logged()).toContain("Go project: running build with go build ./...");
    expect(logged()).toContain("Go project: running tests with go test ./...");
  });

  it("takes your own command over the default for that step only", async () => {
    configure({ commands: { build: "go build -race ./..." } });
    mockDefaultProjectCommands.mockReturnValue({ kind: "Go", commands: { test: "go test ./..." } });

    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(mockRunBuild.mock.calls[0][1].commands).toEqual({ build: "go build -race ./...", test: "go test ./..." });
    expect(logged()).toContain("Commands from .bugzerorc: build: go build -race ./...");
    expect(logged()).not.toContain("Go project: running build");
  });

  it("is not built when you turn the build step off", async () => {
    configure({ commands: { build: false } });
    mockDefaultProjectCommands.mockReturnValue({ kind: "Go", commands: { test: "go test ./..." } });

    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(mockRunBuild.mock.calls[0][1].commands.build).toBe(false);
  });
});

describe("a Rust project", () => {
  let projectDir: string;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-rust-project-test-"));
    fs.writeFileSync(path.join(projectDir, "Cargo.toml"), '[package]\nname = "hello"\n');
    mockDefaultProjectCommands.mockReturnValue({ kind: "Rust", commands: { build: "cargo check", test: "cargo test" } });
    mockRunBuild.mockResolvedValue({ success: true, output: "" });
    mockRunLint.mockResolvedValue({ success: true, output: "", skipped: true, noCommand: true });
    mockRunTests.mockResolvedValue({ success: true, output: "" });
    mockInvoke.mockResolvedValue({ content: "AI REPORT", model: "m" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  it("is checked and tested by hunt with no settings, and says so", async () => {
    await orchestrate({ cwd: projectDir, aiReport: false });

    expect(mockRunBuild.mock.calls[0][1].commands).toEqual({ build: "cargo check", test: "cargo test" });
    const logged = vi.mocked(console.log).mock.calls.flat().join("\n");
    expect(logged).toContain("Rust project: running build with cargo check");
    expect(logged).toContain("Rust project: running tests with cargo test");
  });
});
