import { afterEach, describe, expect, it, vi } from "vitest";
import { withQuietConsole } from "./quiet";

describe("withQuietConsole", () => {
  const before = { log: console.log, info: console.info, debug: console.debug, warn: console.warn, error: console.error };

  afterEach(() => {
    Object.assign(console, before);
  });

  const consoleIsBack = () => (Object.keys(before) as (keyof typeof before)[]).every((name) => console[name] === before[name]);

  it("hands every console method's output to log, a line at a time, and gives back the result", async () => {
    const lines: string[] = [];

    const result = await withQuietConsole((line) => lines.push(line), async () => {
      console.log("one");
      console.info("two %d", 2);
      console.debug({ a: 1 });
      console.warn("careful");
      console.error("bad");
      console.log("first\nsecond\r\nthird");
      return 42;
    });

    expect(result).toBe(42);
    expect(lines).toEqual(["one", "two 2", "{ a: 1 }", "careful", "bad", "first", "second", "third"]);
  });

  it("drops the output when there is no log, and prints nothing", async () => {
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      await withQuietConsole(undefined, async () => {
        console.log("hidden");
        console.error("hidden too");
      });

      expect(stdout).not.toHaveBeenCalled();
      expect(stderr).not.toHaveBeenCalled();
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
  });

  it("puts the console back afterwards", async () => {
    await withQuietConsole(undefined, async () => {
      expect(console.log).not.toBe(before.log);
    });

    expect(consoleIsBack()).toBe(true);
  });

  it("puts the console back, and passes the error on, when the work fails", async () => {
    await expect(
      withQuietConsole(undefined, async () => {
        throw new Error("it broke");
      })
    ).rejects.toThrow("it broke");

    expect(consoleIsBack()).toBe(true);
  });

  it("refuses a second call while one is running, leaving the first alone, and allows one after", async () => {
    const lines: string[] = [];
    let finish!: () => void;
    const first = withQuietConsole((line) => lines.push(line), () => new Promise<string>((resolve) => (finish = () => resolve("done"))));

    await expect(withQuietConsole(undefined, async () => "second")).rejects.toThrow(/already running/);
    console.log("still the first's");
    finish();

    expect(await first).toBe("done");
    expect(lines).toEqual(["still the first's"]);
    expect(consoleIsBack()).toBe(true);
    await expect(withQuietConsole(undefined, async () => "third")).resolves.toBe("third");
  });
});
