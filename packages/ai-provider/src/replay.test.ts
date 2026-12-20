import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createProvider, overrideProvider } from "./routing";
import { loadTape, parseTape, REPLAY_TAPE_VERSION, ReplayProvider, type ReplayTape } from "./replay";

const tape = (...replies: ReplayTape["replies"]): ReplayTape => ({ version: REPLAY_TAPE_VERSION, replies });

describe("ReplayProvider", () => {
  it("answers each request with the next recorded reply, in order", async () => {
    const replay = new ReplayProvider(tape({ content: "one" }, { content: "two" }, { content: "three" }));

    expect((await replay.invoke("a")).content).toBe("one");
    expect((await replay.invoke("b")).content).toBe("two");
    expect((await replay.invoke("c")).content).toBe("three");
  });

  it("gives the same replies to the same requests every time it is run", async () => {
    const recorded = tape({ content: { rootCause: "x", patches: [] } }, { content: "report" });
    const first = new ReplayProvider(recorded);
    const second = new ReplayProvider(recorded);

    const run = async (replay: ReplayProvider) => [await replay.invoke("p1"), await replay.invoke("p2")];

    expect(await run(first)).toEqual(await run(second));
  });

  it("replays text as it is, and an object or a list as its JSON text", async () => {
    const replay = new ReplayProvider(tape({ content: "plain {text}" }, { content: { a: 1 } }, { content: [1, 2] }));

    expect((await replay.invoke("p")).content).toBe("plain {text}");
    expect((await replay.invoke("p")).content).toBe('{"a":1}');
    expect((await replay.invoke("p")).content).toBe("[1,2]");
  });

  it("names the model replay unless the recording names one", async () => {
    const replay = new ReplayProvider(tape({ content: "a" }, { content: "b", model: "some/model" }));

    expect((await replay.invoke("p")).model).toBe("replay");
    expect((await replay.invoke("p")).model).toBe("some/model");
  });

  it("reports no token counts unless the recording has them, and adds up the total when it is left out", async () => {
    const replay = new ReplayProvider(
      tape(
        { content: "a" },
        { content: "b", usage: { prompt_tokens: 10, completion_tokens: 4 } },
        { content: "c", usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 99 } }
      )
    );

    expect((await replay.invoke("p")).usage).toBeUndefined();
    expect((await replay.invoke("p")).usage).toEqual({ prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 });
    expect((await replay.invoke("p")).usage?.total_tokens).toBe(99);
  });

  it("says a reply was cut off only when the recording says so", async () => {
    const replay = new ReplayProvider(tape({ content: "a" }, { content: "b", truncated: true }, { content: "c", truncated: false }));

    expect((await replay.invoke("p")).truncated).toBeUndefined();
    expect((await replay.invoke("p")).truncated).toBe(true);
    expect((await replay.invoke("p")).truncated).toBeUndefined();
  });

  it("keeps every request it was sent, with the options", async () => {
    const replay = new ReplayProvider(tape({ content: "a" }, { content: "b" }));

    await replay.invoke("first", { cwd: "/project", maxTokens: 500 });
    await replay.invoke("second", { model: "other/model" });

    expect(replay.calls).toEqual([
      { prompt: "first", options: { cwd: "/project", maxTokens: 500 } },
      { prompt: "second", options: { model: "other/model" } },
    ]);
  });

  it("counts the replies not used yet", async () => {
    const replay = new ReplayProvider(tape({ content: "a" }, { content: "b" }));
    expect(replay.remaining).toBe(2);

    await replay.invoke("p");
    expect(replay.remaining).toBe(1);

    await replay.invoke("p");
    expect(replay.remaining).toBe(0);
  });

  it("fails like a service would when asked for more than was recorded, saying how many there were", async () => {
    const replay = new ReplayProvider(tape({ content: "only" }));
    await replay.invoke("p");

    await expect(replay.invoke("again")).rejects.toThrow("The replay ran out of recorded replies: it has 1, and request 2 was just made.");
    expect(replay.calls).toHaveLength(2);
    expect(replay.remaining).toBe(0);
  });

  it("is a valid provider for an empty recording that is never asked", () => {
    expect(new ReplayProvider(tape()).remaining).toBe(0);
  });
});

describe("parseTape", () => {
  const bad = (value: unknown) => () => parseTape(value, "T");

  it("accepts a good tape and gives back only the fields it knows", () => {
    const parsed = parseTape({
      version: 1,
      note: "ignored",
      replies: [{ content: "a", extra: 1 }, { content: { b: 1 }, model: "m", truncated: true, usage: { prompt_tokens: 1, completion_tokens: 2 } }],
    });

    expect(parsed).toEqual({
      version: 1,
      replies: [{ content: "a" }, { content: { b: 1 }, model: "m", truncated: true, usage: { prompt_tokens: 1, completion_tokens: 2 } }],
    });
  });

  it("rejects what is not an object, with a message that names the source", () => {
    expect(bad(null)).toThrow("T must be a JSON object");
    expect(bad([])).toThrow("T must be a JSON object");
    expect(bad("x")).toThrow("T must be a JSON object");
  });

  it("rejects a version it does not read", () => {
    expect(bad({ version: 2, replies: [] })).toThrow('T has version 2, but only version 1 is supported.');
    expect(bad({ replies: [] })).toThrow("T has version undefined");
  });

  it("rejects replies that are not a list", () => {
    expect(bad({ version: 1 })).toThrow('T must have a "replies" list.');
    expect(bad({ version: 1, replies: {} })).toThrow('T must have a "replies" list.');
  });

  it("says which reply is wrong and why", () => {
    const withReply = (reply: unknown) => ({ version: 1, replies: [{ content: "ok" }, reply] });

    expect(bad(withReply("text"))).toThrow("T, reply 2: must be an object");
    expect(bad(withReply({}))).toThrow('T, reply 2: "content" must be text, an object or a list.');
    expect(bad(withReply({ content: 5 }))).toThrow('"content" must be text, an object or a list.');
    expect(bad(withReply({ content: null }))).toThrow('"content" must be text, an object or a list.');
    expect(bad(withReply({ content: "a", model: "" }))).toThrow('"model" must be a name.');
    expect(bad(withReply({ content: "a", model: 3 }))).toThrow('"model" must be a name.');
    expect(bad(withReply({ content: "a", truncated: "yes" }))).toThrow('"truncated" must be true or false.');
    expect(bad(withReply({ content: "a", usage: {} }))).toThrow('"usage" must give "prompt_tokens" and "completion_tokens"');
    expect(bad(withReply({ content: "a", usage: { prompt_tokens: -1, completion_tokens: 1 } }))).toThrow('"usage" must give');
    expect(bad(withReply({ content: "a", usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: "2" } }))).toThrow(
      '"usage.total_tokens" must be a number.'
    );
  });

  it("allows an empty text reply, since a model can send one", () => {
    expect(parseTape({ version: 1, replies: [{ content: "" }] }).replies).toEqual([{ content: "" }]);
  });
});

describe("loadTape", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-replay-test-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("reads a tape from a file", () => {
    const file = path.join(dir, "tape.json");
    fs.writeFileSync(file, JSON.stringify({ version: 1, replies: [{ content: "hello" }] }));

    expect(loadTape(file)).toEqual({ version: 1, replies: [{ content: "hello" }] });
  });

  it("keeps the original error as the cause when the file cannot be read or parsed", () => {
    const notJson = path.join(dir, "bad.json");
    fs.writeFileSync(notJson, "{ nope");

    const cause = (file: string) => {
      try {
        loadTape(file);
      } catch (error) {
        return (error as Error).cause;
      }
    };

    expect(cause(path.join(dir, "missing.json"))).toBeInstanceOf(Error);
    expect(cause(notJson)).toBeInstanceOf(SyntaxError);
  });

  it("names the file when it is missing, is not JSON, or is not a tape", () => {
    const missing = path.join(dir, "missing.json");
    expect(() => loadTape(missing)).toThrow(`Could not read the tape ${missing}`);

    const notJson = path.join(dir, "bad.json");
    fs.writeFileSync(notJson, "{ nope");
    expect(() => loadTape(notJson)).toThrow(`The tape ${notJson} is not valid JSON`);

    const notTape = path.join(dir, "wrong.json");
    fs.writeFileSync(notTape, "[]");
    expect(() => loadTape(notTape)).toThrow(`The tape ${notTape} must be a JSON object`);
  });
});

describe("overrideProvider", () => {
  afterEach(() => overrideProvider(undefined));

  it("makes createProvider answer from the replay, whatever model is asked for, without any key", async () => {
    const replay = new ReplayProvider(tape({ content: "replayed" }));
    overrideProvider(replay);

    const result = await createProvider().invoke("fix it", { model: "claude-opus-5-5" });

    expect(result.content).toBe("replayed");
    expect(replay.calls[0].options.model).toBe("claude-opus-5-5");
  });

  it("works for a provider made before the override was set", async () => {
    const provider = createProvider();
    overrideProvider(new ReplayProvider(tape({ content: "late" })));

    expect((await provider.invoke("fix it")).content).toBe("late");
  });

  it("goes back to the real services when it is cleared", async () => {
    const real = new ReplayProvider(tape({ content: "from the service" }));
    const provider = createProvider({ openrouter: real });
    overrideProvider(new ReplayProvider(tape({ content: "replayed" })));
    expect((await provider.invoke("p", { model: "a/b" })).content).toBe("replayed");

    overrideProvider(undefined);

    expect((await provider.invoke("p", { model: "a/b" })).content).toBe("from the service");
  });
});
