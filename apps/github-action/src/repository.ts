import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

/**
 * The top folder of the checked-out repository that `cwd` is in: a pull request names files from there, while a fix
 * names them from the project's folder (the Action's `path` input). Falls back to the workspace GitHub gives the job,
 * if the folder is in it.
 */
export function repositoryRoot(cwd: string): string {
  const start = fs.realpathSync.native(path.resolve(cwd));
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    if (dir === path.dirname(dir)) break;
  }
  const workspace = process.env.GITHUB_WORKSPACE;
  if (workspace) {
    const top = fs.realpathSync.native(workspace);
    if (isInside(top, start)) return top;
  }
  return start;
}

/** Whether `target` is `dir` or somewhere under it. */
function isInside(dir: string, target: string): boolean {
  const relative = path.relative(dir, target);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** `file` as a pull request names it: from the repository's root, with / separators. Throws for a file outside it. */
export function repositoryPath(root: string, cwd: string, file: string): string {
  const absolute = fs.realpathSync.native(path.resolve(cwd, file));
  const relative = path.relative(root, absolute);
  if (relative === "" || !isInside(root, absolute)) {
    throw new Error(`${file} is outside the repository at ${root}, so it cannot be part of the pull request.`);
  }
  return relative.split(path.sep).join("/");
}

/**
 * Whether the repository has the file as executable. Git's index is asked first, because not every file system keeps
 * the bit (Windows does not); without git, the file itself is looked at.
 */
export function isExecutable(root: string, repoPath: string): boolean {
  try {
    const listed = execFileSync("git", ["-C", root, "ls-files", "--stage", "--", `:(literal)${repoPath}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (listed) return listed.startsWith("100755 ");
  } catch {
    // no git, or not a git repository
  }
  return (fs.statSync(path.join(root, repoPath)).mode & 0o111) !== 0;
}
