import { StateGraph, START, END } from "@langchain/langgraph";
import { GraphState } from "./state";
import { OpenRouterProvider } from "@opspilot/ai-provider";
import { buildAnalysisPrompt } from "@opspilot/prompts";
import { getProtectionSettings } from "@opspilot/config";
import { applyPatches, previewPatches, renderUnifiedDiff } from "@opspilot/patcher";
import {
  planFocusedTests,
  runFocusedTests,
  runValidationPipeline,
  usableFocusedResult,
  type PipelineResult,
  type StepCommands,
} from "@opspilot/analyzers";
import { describeSnapshot, recordAttempt, snapshotOf, startTracking, type PipelineStep } from "./progress";
import { runToolConversation } from "./tools/conversation";
import {
  checkBudget,
  countCallTokens,
  createProtectedPathRules,
  type AIFixSuggestion,
  type ApprovalHandler,
} from "@opspilot/shared";

const provider = new OpenRouterProvider();

/** Which files must not be edited, or shown to the model, in this project (built-in list plus .bugzerorc). */
function protectionFor(cwd: string) {
  return createProtectedPathRules(getProtectionSettings(cwd));
}

/**
 * The exact prompt the first attempt sends to the AI model for these error logs. The repair loop builds its
 * prompt with this same function, so what you preview is what is sent. Calls no model and changes nothing.
 * `toolRequests` is how many requests to read and search the project the model is offered (none by default).
 */
export function previewAnalysisPrompt(cwd: string, logs: string, options: { toolRequests?: number } = {}): string {
  return buildAnalysisPrompt(logs, cwd, { rules: protectionFor(cwd), toolRequests: options.toolRequests });
}

/** The fix in a model's reply, or null (with a warning) when the reply does not hold a usable one. */
function parseFix(response: string): AIFixSuggestion | null {
  try {
    const cleaned = response
      .replace(/```json\n?/g, "")
      .replace(/```\n?/g, "")
      .trim();
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      console.warn("[BugZero] AI response did not contain a valid JSON object.");
      return null;
    }
    const parsed = JSON.parse(jsonMatch[0]) as AIFixSuggestion;
    if (Array.isArray(parsed.patches) && parsed.patches.length > 0) return parsed;
    console.warn("[BugZero] AI response JSON did not contain a non-empty \"patches\" array.");
  } catch (e) {
    console.error("[BugZero] Failed to parse AI response:", e);
  }
  return null;
}

// ── Node: ask the AI for a fix, serving its tool requests, and parse the fix ──
async function analyzeNode(state: typeof GraphState.State) {
  const attempt = state.attempts + 1;
  const maxRequests = state.tools ? state.maxToolRequests : 0;
  // What the requests of this attempt have cost so far; an attempt can take several.
  const spent = { promptTokens: 0, completionTokens: 0, estimated: false };
  let sent = 0;
  let modelUsed = "";
  let budgetStop: string | null = null;

  /** One request to the model, if the token budget leaves room for it. */
  const ask = async (prompt: string): Promise<string | null> => {
    const used = () => state.promptTokens + state.completionTokens + spent.promptTokens + spent.completionTokens;
    const budget = checkBudget(state.maxTokens, used(), prompt);
    if (!budget.allowed) {
      budgetStop = budget.reason;
      console.log(`\n[BugZero] ${budget.reason} Stopping ${sent === 0 ? "before" : "during"} attempt ${attempt}.`);
      return null;
    }

    if (sent === 0) console.log(`\n[BugZero] Attempt ${attempt}/${state.maxAttempts} — asking AI…`);
    const result = await provider.invoke(prompt, { cwd: state.cwd, maxTokens: budget.maxReplyTokens });
    sent++;
    modelUsed = result.model;

    const tokens = countCallTokens(state.maxTokens, prompt, result);
    spent.promptTokens += tokens.promptTokens;
    spent.completionTokens += tokens.completionTokens;
    spent.estimated ||= tokens.estimated;
    if (state.maxTokens !== undefined) {
      const note = tokens.estimated ? " (an estimate: the model did not report its token usage)" : "";
      console.log(`[BugZero] Token budget: ${used()} of ${state.maxTokens} used${note}.`);
      if (result.truncated) console.log("[BugZero] The AI reply was cut off by its length limit, so it may be unusable.");
    }
    return result.content;
  };

  const { reply, limitReached } = await runToolConversation({
    prompt: previewAnalysisPrompt(state.cwd, state.logs, { toolRequests: maxRequests }),
    cwd: state.cwd,
    rules: protectionFor(state.cwd),
    maxRequests,
    ask,
    onRequest: (summary, used) =>
      console.log(`[BugZero] The AI asked to look further (request ${used} of ${maxRequests}): ${summary}`),
  });

  // Nothing was sent, so this was not an attempt.
  if (sent === 0) return { budgetStop };

  const cost = {
    attempts: attempt,
    modelUsed,
    promptTokens: spent.promptTokens,
    completionTokens: spent.completionTokens,
    tokensEstimated: spent.estimated,
  };
  // The budget ran out between a tool request and the request that would have answered it.
  if (reply === null) return { ...cost, budgetStop };

  if (limitReached) {
    console.warn("[BugZero] The AI asked to look further again after its last request, so this attempt has no fix.");
  }
  return { ...cost, analysis: reply, fixSuggestion: limitReached ? null : parseFix(reply) };
}

/** The state update for a fix that could not be applied: tell the model why, and skip verifying this attempt. */
function patchFailure(state: typeof GraphState.State, error: string | undefined) {
  console.error(`[BugZero] Patch failed: ${error}`);
  const updatedLogs = `${state.logs}\n\n⚠️ [BugZero System Warning] Your previous patch suggestion failed with the following error:\n- ${error}\n\nAny other files from that same suggestion were rolled back to keep the change atomic. Please check if the file path(s) are correct relative to the project root and make sure you target the correct file(s) that contain the build error.`;
  return {
    logs: updatedLogs,
    patchFailed: true,
  };
}

// ── Node: apply the patch suggested by the AI ──────────────────────────────
async function applyFixNode(state: typeof GraphState.State) {
  if (!state.fixSuggestion) {
    console.warn("[BugZero] No fix suggestion available — skipping patch.");
    return { patchFailed: false };
  }

  const { patches, explanation } = state.fixSuggestion;
  const fileList = patches.map((p) => p.filePath).join(", ");

  console.log(`[BugZero] Patching ${patches.length} file${patches.length === 1 ? "" : "s"}: ${fileList}`);
  console.log(`[BugZero] Reason:   ${explanation}`);

  if (state.approve) {
    // Work out exactly what would be written, without writing it, and let the person decide.
    const preview = previewPatches(state.cwd, patches, { protection: protectionFor(state.cwd) });
    if (!preview.success) return patchFailure(state, preview.error);

    const files = preview.changes.map((change) => change.filePath);
    const decision = await state.approve({
      attempt: state.attempts,
      maxAttempts: state.maxAttempts,
      rootCause: state.fixSuggestion.rootCause,
      explanation,
      files,
      diff: renderUnifiedDiff(preview.changes),
    });
    if (!decision.approved) {
      console.log("[BugZero] Fix declined — nothing was changed.");
      const note = decision.note?.trim();
      const userNote = note ? ` The user's note: "${note}".` : "";
      const declinedLogs = `${state.logs}\n\n⚠️ [BugZero System Warning] Your previous patch suggestion was declined by the user, so nothing was changed. The files it would have changed were: ${files.join(", ")}.${userNote} Propose a different fix.`;
      return { logs: declinedLogs, patchFailed: true, declinedFixes: 1 };
    }
  }

  const result = applyPatches(state.cwd, patches, {
    alreadyBackedUp: state.backedUpFiles,
    protection: protectionFor(state.cwd),
  });
  if (!result.success) return patchFailure(state, result.error);

  for (const applied of result.applied) {
    console.log(`[BugZero] Backup saved to: ${applied.backupPath}`);
    if (applied.matchStrategy !== "exact") {
      console.log(`[BugZero] Note: exact match failed for ${applied.filePath} — patch applied via ${applied.matchStrategy} matching.`);
    }
  }

  // Record the patches that really reached disk; a failed (rolled-back) attempt returned above and adds nothing.
  return {
    appliedFix: state.fixSuggestion,
    backedUpFiles: result.applied.map((applied) => applied.absolutePath),
    patchFailed: false,
  };
}

/**
 * Checks whether the project passes now. While the tests are what is failing, the files that failed are re-run
 * on their own first, which is much quicker than the whole pipeline on a big project. That is only a shortcut for
 * attempts that still fail: once those files pass, the full pipeline runs, so a fix is never called done on a
 * partial check. When the failing files or the test runner cannot be worked out, or the focused run does not
 * look like a real test run, the full pipeline runs as it always did.
 */
async function validate(state: typeof GraphState.State): Promise<PipelineResult> {
  const options = { timeoutMs: state.timeoutMs };

  if (state.focusTests !== false && state.progress?.last.step === "test") {
    const plan = planFocusedTests(state.cwd, state.logs, state.commands?.test);
    if (plan) {
      console.log(
        `[BugZero] Re-running only the failing test file${plan.files.length === 1 ? "" : "s"}: ${plan.files.join(", ")} (the full pipeline runs once they pass)…`
      );
      const focused = await runFocusedTests(plan, state.cwd, options);
      if (usableFocusedResult(state.cwd, focused)) {
        return { success: false, step: "test", output: focused.output };
      }
      console.log(
        focused.success
          ? "[BugZero] Those tests pass now — running the full pipeline to confirm…"
          : "[BugZero] The focused run did not report any failing test file, so it is not trusted — running the full pipeline instead…"
      );
    }
  }

  return runValidationPipeline(state.cwd, { ...options, commands: state.commands });
}

// ── Node: re-run the pipeline to verify the fix worked ───────────────────
async function verifyNode(state: typeof GraphState.State) {
  // If this attempt's patch failed, do not run the validation pipeline (saves time) and preserve the warning in logs
  if (state.patchFailed) {
    console.log("[BugZero] Skipping validation pipeline because the patch failed to apply.");
    return {
      success: false,
      logs: state.logs,
    };
  }

  console.log("[BugZero] Re-running validation pipeline to verify fix…");
  const result = await validate(state);

  if (result.success) {
    console.log("[BugZero] ✅ Validation succeeded!");
  } else {
    console.log(`[BugZero] ❌ Validation failed at step "${result.step}". New error output captured.`);
  }

  if (result.success) return { success: true, logs: "" };

  // Did this attempt get anywhere? Compare with the best result so far, and stop early after `patience`
  // attempts in a row that did not (but never before the last attempt, which ends the run anyway).
  const progress = recordAttempt(state.progress, snapshotOf(result.step, result.output));
  const stuck = state.patience > 0 && progress.stagnantAttempts >= state.patience && state.attempts < state.maxAttempts;
  if (stuck) {
    console.log(
      `[BugZero] No progress in ${progress.stagnantAttempts} attempt(s) in a row (best so far: ${describeSnapshot(progress.best)}; now: ${describeSnapshot(progress.last)}) — stopping early instead of using the remaining attempt(s).`
    );
  }
  return { success: false, logs: result.output, progress, stoppedForNoProgress: stuck };
}

// ── Router: loop or exit ───────────────────────────────────────────────────
function shouldRetry(state: typeof GraphState.State) {
  if (state.success) return END;
  if (state.stoppedForNoProgress) return END;
  if (state.attempts >= state.maxAttempts) {
    console.log(
      `[BugZero] Max attempts (${state.maxAttempts}) reached — giving up.`
    );
    return END;
  }
  return "analyze" as const;
}

/** Nothing to apply or verify when the token budget stopped the request from being made. */
function afterAnalyze(state: typeof GraphState.State) {
  return state.budgetStop ? END : ("apply_fix" as const);
}

// ── Graph assembly — chain calls so TS generics track node names ───────────
export const workflow = new StateGraph(GraphState)
  .addNode("analyze", analyzeNode)
  .addNode("apply_fix", applyFixNode)
  .addNode("verify", verifyNode)
  .addEdge(START, "analyze")
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  .addConditionalEdges("analyze", afterAnalyze as any)
  .addEdge("apply_fix", "verify")
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  .addConditionalEdges("verify", shouldRetry as any)
  .compile();

export interface RepairInput {
  cwd: string;
  logs: string;
  maxAttempts: number;
  /** Per-command timeout in milliseconds for each validation step (default: no limit) */
  timeoutMs?: number;
  /** When given, each proposed fix is shown to it first and is only written if it approves */
  approve?: ApprovalHandler;
  /**
   * Stop early after this many attempts in a row that make no progress: not fewer errors, and not a later step
   * (build, then lint, then tests) failing. 0 or not given means never stop early.
   */
  patience?: number;
  /**
   * While tests are what is failing, re-run just the failing test files between attempts, and run the full
   * pipeline once they pass. Defaults to true; false always runs the full pipeline.
   */
  focusTests?: boolean;
  /** The most AI tokens the attempts may use between them (default: no limit) */
  maxTokens?: number;
  /**
   * Let the model ask to read and search the project before it proposes a fix. Defaults to false. What it
   * asks for is sent to it, except secrets, protected files, .git, node_modules and build output.
   */
  tools?: boolean;
  /** With `tools`, the most such requests in each attempt (default 3) */
  maxToolRequests?: number;
  /** The project's own build, lint and test commands; steps not listed run their package.json script */
  commands?: StepCommands;
  /** Which step the starting failure came from; lets the very first attempt be compared with it */
  initialStep?: PipelineStep;
}

/**
 * Runs the repair graph. Each attempt takes three graph steps (analyze →
 * apply_fix → verify), so LangGraph's default recursion limit of 25 would
 * abort any run asking for more than ~8 attempts; scale it to the request.
 */
export function runRepairWorkflow(input: RepairInput) {
  const { initialStep, ...rest } = input;
  return workflow.invoke(
    {
      ...rest,
      attempts: 0,
      success: false,
      progress: initialStep ? startTracking(snapshotOf(initialStep, input.logs)) : null,
    },
    { recursionLimit: input.maxAttempts * 3 + 5 }
  );
}

