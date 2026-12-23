export * from "./framework-detector";
export * from "./orchestrator";
export { projectPackageManager } from "./project-check";
export { describeProject, type ProjectSummary, type StepPlan } from "./project-steps";
export { resolveWorkspaceTarget, type WorkspaceTarget } from "./workspace-target";
export { modelAccess, suggestedModel, SUGGESTED, type ModelAccess } from "./model-access";
export {
  resolveAiReport,
  resolveFocusTests,
  resolveMaxAttempts,
  resolveMaxTokens,
  resolveMaxToolRequests,
  resolvePatience,
  resolveTimeoutMs,
  resolveTools,
  resolveTriageModel,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_TOOL_REQUESTS,
  DEFAULT_PATIENCE,
} from "./options";
export { detectPackageManager, type PackageManager } from "@bugzero/analyzers";