// What every provider must do the same way, as one suite that is run against each of them (see contract.test.ts).
// Each provider is put behind a local fake server, so nothing leaves the machine. Not part of the package's exports.
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIProvider } from "./provider";

/** What the fake service is told to answer with, in terms that do not depend on the provider. */
export type ContractReply =
  | { kind: "ok"; text?: string; cutOff?: boolean; promptTokens?: number; completionTokens?: number }
  | { kind: "error"; status: number; message: string };

/** A request as the fake service saw it, in terms that do not depend on the provider. */
export interface SeenRequest {
  model: string;
  /** The text of the one user message */
  prompt: string;
  /** The reply limit sent, if any */
  limit?: number;
  /** The key, as the service received it */
  authorization?: string;
}

export interface RunningFake {
  provider: AIProvider;
  requests(): SeenRequest[];
  close(): Promise<void>;
}

export interface ProviderUnderTest {
  name: string;
  /** A model name that routes to this provider */
  model: string;
  /** The environment variable the key is read from. Left out for a service that needs no key. */
  keyName?: string;
  /** Starts the fake service and a provider pointed at it, with credentials set unless told otherwise (ignored when there is no key) */
  start(respond: (index: number) => ContractReply, options?: { credentials?: boolean }): Promise<RunningFake>;
}

export function describeProviderContract(subject: ProviderUnderTest): void {
  describe(`${subject.name} meets the provider contract`, () => {
    let dir: string;
    let running: RunningFake | undefined;
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "bugzero-contract-test-"));
      fs.writeFileSync(path.join(dir, ".bugzerorc"), JSON.stringify({ model: subject.model }));
      consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(async () => {
      await running?.close();
      running = undefined;
      consoleErrorSpy.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
    });

    const start = async (respond: (index: number) => ContractReply = () => ({ kind: "ok", text: "fixed!" }), options?: { credentials?: boolean }) =>
      (running = await subject.start(respond, options));
    const printed = () => consoleErrorSpy.mock.calls.map((call) => call.join(" ")).join("\n");

    it("answers with the reply text and the model it was asked for", async () => {
      const fake = await start();

      const result = await fake.provider.invoke("fix this", { cwd: dir });

      expect(result.content).toBe("fixed!");
      expect(result.model).toBe(subject.model);
    });

    it("sends the prompt as the one user message, to the model in .bugzerorc, with the key if there is one", async () => {
      const fake = await start();

      await fake.provider.invoke("fix this", { cwd: dir });

      expect(fake.requests()).toHaveLength(1);
      expect(fake.requests()[0]).toMatchObject({ model: subject.model, prompt: "fix this" });
      expect(fake.requests()[0].authorization).toBe(subject.keyName ? "Bearer test-key" : undefined);
    });

    it("uses the model a request names instead of the one in .bugzerorc", async () => {
      const fake = await start();
      const other = `${subject.model}-other`;

      const result = await fake.provider.invoke("pick files", { cwd: dir, model: other });

      expect(fake.requests()[0].model).toBe(other);
      expect(result.model).toBe(other);
    });

    it("reports prompt, completion and total tokens", async () => {
      const fake = await start(() => ({ kind: "ok", promptTokens: 120, completionTokens: 30 }));

      const result = await fake.provider.invoke("fix this", { cwd: dir });

      expect(result.usage).toEqual({ prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 });
    });

    it("passes on the reply limit it is given", async () => {
      const fake = await start();

      await fake.provider.invoke("fix this", { cwd: dir, maxTokens: 700 });

      expect(fake.requests()[0].limit).toBe(700);
    });

    it("says when the reply was cut off by its limit, and only then", async () => {
      const cut = await start(() => ({ kind: "ok", text: '{"rootC', cutOff: true }));
      expect((await cut.provider.invoke("fix this", { cwd: dir, maxTokens: 700 })).truncated).toBe(true);
      await cut.close();

      const whole = await start();
      expect((await whole.provider.invoke("fix this", { cwd: dir, maxTokens: 700 })).truncated).toBeUndefined();
    });

    it("returns empty text, not an error, when a reply has none (the limit can be spent thinking)", async () => {
      const fake = await start(() => ({ kind: "ok", text: "", cutOff: true }));

      const result = await fake.provider.invoke("fix this", { cwd: dir, maxTokens: 700 });

      expect(result.content).toBe("");
      expect(result.truncated).toBe(true);
    });

    it.skipIf(!subject.keyName)("stops with a message that names the key, and sends nothing, when there is no key", async () => {
      const fake = await start(undefined, { credentials: false });

      await expect(fake.provider.invoke("fix this", { cwd: dir })).rejects.toThrow(/Missing/);

      expect(fake.requests()).toEqual([]);
      expect(printed()).toContain(subject.keyName);
    });

    it("keeps the error the service raised as the cause of the one it throws", async () => {
      const fake = await start(() => ({ kind: "error", status: 500, message: "the service is down" }));

      const thrown = await fake.provider.invoke("fix this", { cwd: dir }).catch((error: unknown) => error);

      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).cause).toBeDefined();
    });

    it("reports a failure with the service's own message, and names the key if there is one", async () => {
      const fake = await start(() => ({ kind: "error", status: 401, message: "that key is wrong" }));

      await expect(fake.provider.invoke("fix this", { cwd: dir })).rejects.toThrow(/API failed: that key is wrong/);

      expect(printed()).toContain("that key is wrong");
      if (subject.keyName) expect(printed()).toContain(subject.keyName);
    });
  });
}
