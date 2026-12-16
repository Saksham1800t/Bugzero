import { format } from "util";

let running = false;

/**
 * Runs `work` with everything BugZero prints (console.log, info, debug, warn and error) handed to `log` one line at a
 * time instead, or dropped when there is no `log`, and puts the console back afterwards, whatever happens.
 *
 * The console is one per process, so this can only hold for one call at a time: a second call while one is running
 * fails at once, and says so, rather than mixing the two runs' lines or restoring the wrong console.
 */
export async function withQuietConsole<T>(log: ((line: string) => void) | undefined, work: () => Promise<T>): Promise<T> {
  if (running) {
    throw new Error(
      "bugzero: another hunt() or rescue() is already running in this process. They cannot overlap, because BugZero's progress output goes through the one console; wait for the first to finish."
    );
  }
  running = true;

  const original = { log: console.log, info: console.info, debug: console.debug, warn: console.warn, error: console.error };
  const handOver = (...args: unknown[]) => {
    if (!log) return;
    for (const line of format(...args).split(/\r?\n/)) log(line);
  };
  console.log = handOver;
  console.info = handOver;
  console.debug = handOver;
  console.warn = handOver;
  console.error = handOver;
  try {
    return await work();
  } finally {
    Object.assign(console, original);
    running = false;
  }
}
