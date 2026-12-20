// A provider that answers from a recording instead of a model, for the benchmark and for tests that must run
// offline: the same requests always get the same replies, and nothing leaves the machine. It is not a service
// anyone can choose with a model name, so it is not part of what `createProvider` routes to (see `overrideProvider`).
import fs from "fs";
import type { AIProvider, InvokeOptions, InvokeResult } from "./provider";

/** The version of the tape format this code reads. */
export const REPLAY_TAPE_VERSION = 1;

/** One reply a model gave, in the order it was asked for. */
export interface RecordedReply {
  /**
   * What the model said. Text is replayed as it is; an object or array is replayed as its JSON text, which is
   * what the fix replies are, so a tape can be written without escaping JSON inside JSON.
   */
  content: string | Record<string, unknown> | unknown[];
  /** The model's name, as reported with the reply (default "replay") */
  model?: string;
  /** What the reply cost, as reported with it. Left out: the reply carries no token counts. */
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens?: number };
  /** True when the reply was cut off by its length limit */
  truncated?: boolean;
}

/** A recording: the replies, answered one per request, in order. */
export interface ReplayTape {
  version: typeof REPLAY_TAPE_VERSION;
  replies: RecordedReply[];
}

/** A request the replay was asked, kept so a test can look at what BugZero sent. */
export interface ReplayCall {
  prompt: string;
  options: InvokeOptions;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * Checks a tape that was read from JSON and gives it back typed. Throws an Error that says what is wrong and where,
 * so a mistake in a recording is found when it is read and not halfway through a run.
 */
export function parseTape(value: unknown, source = "The tape"): ReplayTape {
  if (!isObject(value)) throw new Error(`${source} must be a JSON object with "version" and "replies".`);
  if (value.version !== REPLAY_TAPE_VERSION) {
    throw new Error(`${source} has version ${JSON.stringify(value.version)}, but only version ${REPLAY_TAPE_VERSION} is supported.`);
  }
  if (!Array.isArray(value.replies)) throw new Error(`${source} must have a "replies" list.`);

  const replies = value.replies.map((reply: unknown, index): RecordedReply => {
    const where = `${source}, reply ${index + 1}`;
    if (!isObject(reply)) throw new Error(`${where}: must be an object with "content".`);
    const { content, model, usage, truncated } = reply;
    if (typeof content !== "string" && !isObject(content) && !Array.isArray(content)) {
      throw new Error(`${where}: "content" must be text, an object or a list.`);
    }
    if (model !== undefined && (typeof model !== "string" || model === "")) {
      throw new Error(`${where}: "model" must be a name.`);
    }
    if (truncated !== undefined && typeof truncated !== "boolean") throw new Error(`${where}: "truncated" must be true or false.`);

    let checkedUsage: RecordedReply["usage"];
    if (usage !== undefined) {
      if (!isObject(usage) || !isCount(usage.prompt_tokens) || !isCount(usage.completion_tokens)) {
        throw new Error(`${where}: "usage" must give "prompt_tokens" and "completion_tokens" as numbers.`);
      }
      if (usage.total_tokens !== undefined && !isCount(usage.total_tokens)) {
        throw new Error(`${where}: "usage.total_tokens" must be a number.`);
      }
      checkedUsage = {
        prompt_tokens: usage.prompt_tokens,
        completion_tokens: usage.completion_tokens,
        ...(usage.total_tokens === undefined ? {} : { total_tokens: usage.total_tokens }),
      };
    }

    return {
      content,
      ...(model === undefined ? {} : { model }),
      ...(checkedUsage ? { usage: checkedUsage } : {}),
      ...(truncated === undefined ? {} : { truncated }),
    };
  });

  return { version: REPLAY_TAPE_VERSION, replies };
}

/** Reads a tape from a JSON file. */
export function loadTape(file: string): ReplayTape {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new Error(`Could not read the tape ${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`The tape ${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  return parseTape(value, `The tape ${file}`);
}

/**
 * Answers each request with the next recorded reply, whatever the request says. Asked for more than was recorded, it
 * throws, the way a service that failed would, and says how many replies there were.
 */
export class ReplayProvider implements AIProvider {
  /** Every request made so far, including one that found no reply left */
  readonly calls: ReplayCall[] = [];
  private position = 0;

  constructor(private readonly tape: ReplayTape) {}

  /** How many recorded replies have not been used yet */
  get remaining(): number {
    return this.tape.replies.length - this.position;
  }

  async invoke(prompt: string, options: InvokeOptions = {}): Promise<InvokeResult> {
    this.calls.push({ prompt, options: { ...options } });

    const recorded = this.tape.replies[this.position];
    if (recorded === undefined) {
      const count = this.tape.replies.length;
      throw new Error(
        `The replay ran out of recorded replies: it has ${count}, and request ${this.calls.length} was just made.`
      );
    }
    this.position++;

    return {
      content: typeof recorded.content === "string" ? recorded.content : JSON.stringify(recorded.content),
      model: recorded.model ?? "replay",
      ...(recorded.usage
        ? {
            usage: {
              prompt_tokens: recorded.usage.prompt_tokens,
              completion_tokens: recorded.usage.completion_tokens,
              total_tokens: recorded.usage.total_tokens ?? recorded.usage.prompt_tokens + recorded.usage.completion_tokens,
            },
          }
        : {}),
      ...(recorded.truncated ? { truncated: true } : {}),
    };
  }
}
