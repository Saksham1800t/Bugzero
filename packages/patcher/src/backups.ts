import fs from "fs";

/** The suffix of the copy of a file's original, saved next to it before BugZero first edits it: `<file>.bugzero.bak`. */
export const BACKUP_SUFFIX = ".bugzero.bak";

/**
 * What the suffix was called before the rename. Backups with it may still be on disk from an earlier version, so they
 * are still found by `undo` and the diff, and still protected. Nothing writes them any more.
 */
export const LEGACY_BACKUP_SUFFIX = ".opspilot.bak";

/** The suffix of the note kept next to a backup: `<file>.bugzero.bak.sha` holds the fingerprint of the fixed file. */
export const FINGERPRINT_SUFFIX = ".sha";

/** Every suffix a backup can have, the current one first. */
export const BACKUP_SUFFIXES: readonly string[] = [BACKUP_SUFFIX, LEGACY_BACKUP_SUFFIX];

/** The backup that holds the original of `absoluteFilePath`: the current one, else one an earlier version left. */
export function findBackupFor(absoluteFilePath: string): string | undefined {
  return BACKUP_SUFFIXES.map((suffix) => absoluteFilePath + suffix).find((backup) => fs.existsSync(backup));
}

/** The suffix `backupPath` ends with, or undefined when it is not a backup. */
export function backupSuffixOf(backupPath: string): string | undefined {
  return BACKUP_SUFFIXES.find((suffix) => backupPath.endsWith(suffix));
}

/** Removes a backup an earlier version left for the file, and its note. Best effort. */
export function removeLegacyBackup(absoluteFilePath: string): void {
  for (const leftover of [absoluteFilePath + LEGACY_BACKUP_SUFFIX, absoluteFilePath + LEGACY_BACKUP_SUFFIX + FINGERPRINT_SUFFIX]) {
    try {
      fs.unlinkSync(leftover);
    } catch {
      // not there, or cannot be removed: the new backup is used first either way
    }
  }
}
