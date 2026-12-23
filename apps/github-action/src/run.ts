import fs from "fs";
import path from "path";
import { orchestrateAndFix } from "@bugzero/core";
import { uniqueFilePaths } from "@bugzero/shared";
import { MinimalOctokit, openFixPullRequest, RepoRef } from "./open-pull-request";
import { isExecutable, repositoryPath, repositoryRoot } from "./repository";

export interface RunOptions {
  cwd: string;
  maxAttempts: number;
  /** Stop any build/lint/test command that runs longer than this many seconds (default: no limit) */
  timeoutSeconds?: number;
  octokit: MinimalOctokit;
  repo: RepoRef;
  baseBranch: string;
  branchPrefix?: string;
}

export interface RunResult {
  fixed: boolean;
  /** True when the project already passed, so there was nothing to fix. */
  alreadyPassing?: boolean;
  prUrl?: string;
  prNumber?: number;
  reason?: string;
}

/** Runs BugZero's repair loop, then opens a fix PR if it succeeded. */
export async function run(options: RunOptions): Promise<RunResult> {
  const { cwd, maxAttempts, timeoutSeconds, octokit, repo, baseBranch, branchPrefix = "bugzero-fix" } = options;

  const result = await orchestrateAndFix({ cwd, maxAttempts, timeoutSeconds });

  // Zero attempts with success means validation passed before any fix was needed.
  if (result.success && result.attempts === 0) {
    return { fixed: false, alreadyPassing: true };
  }

  if (!result.success || !result.appliedFix) {
    return { fixed: false, reason: result.error ?? "No fix was found." };
  }

  // The working tree already holds every attempt's edits, so commit each touched file's current content once.
  const root = repositoryRoot(cwd);
  const files = uniqueFilePaths(result.appliedFix.patches).map((filePath) => {
    const repoPath = repositoryPath(root, cwd, filePath);
    return {
      path: repoPath,
      content: fs.readFileSync(path.resolve(cwd, filePath), "utf-8"),
      executable: isExecutable(root, repoPath),
    };
  });

  const fileList = files.map((f) => `- \`${f.path}\``).join("\n");
  const branchName = `${branchPrefix}-${Date.now()}`;

  const { prUrl, prNumber } = await openFixPullRequest({
    octokit,
    repo,
    baseBranch,
    branchName,
    commitMessage: `fix: ${result.appliedFix.explanation}`,
    prTitle: `🤖 BugZero: ${result.appliedFix.explanation}`,
    prBody: [
      `BugZero automatically fixed a build failure after ${result.attempts} attempt(s).`,
      "",
      `**Root cause:** ${result.appliedFix.rootCause}`,
      "",
      "**Files changed:**",
      fileList,
      "",
      "---",
      "*Opened automatically by [BugZero](https://www.npmjs.com/package/bugzero).*",
    ].join("\n"),
    files,
  });

  return { fixed: true, prUrl, prNumber };
}
