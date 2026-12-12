// WP-0.2: a reply cut off by the output limit is its own failure. It is retried once, with a larger limit and without the cut-off
// text in the prompt; a second cut-off ends as a plain error. Tested offline against a stubbed provider (no network).
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, getDbCompat } from "../manifest/store";
import { persistProviderChoice } from "./providers";
import { callJson, callLlm } from "./classify";
import { capabilitiesFor, UNKNOWN_MODEL_RETRY_MAX_OUTPUT_TOKENS } from "./capabilities";

// WP-1.1: the retry ceiling is the model's own maximum from the capability table (it was 8,192 for every model in WP-0.2).
// The default low-tier models of the two providers these tests use:
const OPENAI_MAX = capabilitiesFor("openai", "gpt-6-luna").maxOutputTokens!; // 128000, OpenAI page
const ANTHROPIC_MAX = capabilitiesFor("anthropic", "claude-haiku-4-5-20251001").maxOutputTokens!; // 64000, Anthropic page
import { OutputTruncatedError } from "./stop_reason";
import { getBudgetSnapshot } from "./budget";
import { safeRmSync } from "../platform/fs_retry.js";

const Schema = z.object({ name: z.string() });
const PROMPT = { system: "SYSTEM RULES", user: "THE REQUEST" };
const CUT_OFF = '{"name":"CUTOFF_MARKER_abc';

let cwd: string;
let tmp: string;
let realFetch: typeof fetch;
let log: typeof console.log;
const saved: Record<string, string | undefined> = {};
const ENV = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"];
let bodies: Record<string, any>[];

type Reply = { content: string; finish?: string };
const chatReply = (r: Reply): Response =>
  new Response(JSON.stringify({ choices: [{ message: { content: r.content }, ...(r.finish ? { finish_reason: r.finish } : {}) }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 });
const anthropicReply = (r: Reply): Response =>
  new Response(JSON.stringify({ content: [{ type: "text", text: r.content }], ...(r.finish ? { stop_reason: r.finish } : {}), usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200 });

function stub(replies: Reply[], build: (r: Reply) => Response = chatReply): void {
  let i = 0;
  globalThis.fetch = (async (_u: unknown, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    return build(replies[Math.min(i++, replies.length - 1)]!);
  }) as unknown as typeof fetch;
}
const userText = (b: Record<string, any>): string => (b.messages as { role: string; content: string }[]).filter((m) => m.role === "user").map((m) => m.content).join("\n");
const rows = (): { status: string; output_tokens: number; cost_usd: number }[] =>
  getDbCompat().query("SELECT status, output_tokens, cost_usd FROM llm_call_log ORDER BY id").all() as never;

beforeEach(() => {
  cwd = process.cwd();
  tmp = mkdtempSync(join(tmpdir(), "purix-truncation-"));
  process.chdir(tmp);
  realFetch = globalThis.fetch;
  log = console.log;
  console.log = () => {};
  bodies = [];
  for (const k of ENV) saved[k] = process.env[k];
  process.env.OPENAI_API_KEY = "sk-test";
  process.env.ANTHROPIC_API_KEY = "ak-test";
  persistProviderChoice("openai");
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.log = log;
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  closeDb();
  process.chdir(cwd);
  safeRmSync(tmp);
});

describe("callJson on a cut-off reply", () => {
  it("makes exactly two calls on one cut-off: the second has a larger limit and does not carry the cut-off text", async () => {
    stub([{ content: CUT_OFF, finish: "length" }, { content: '{"name":"whole"}', finish: "stop" }]);
    await expect(callJson(PROMPT, Schema, "test", "repair")).resolves.toEqual({ name: "whole" });
    expect(bodies.length).toBe(2);
    expect(bodies[0]!.max_completion_tokens).toBeUndefined(); // unchanged request on the first call
    expect(bodies[1]!.max_completion_tokens).toBe(OPENAI_MAX);
    expect(JSON.stringify(bodies[1])).not.toContain("CUTOFF_MARKER");
    expect(userText(bodies[1]!)).toBe("THE REQUEST"); // same request, no format-retry notice
  });

  it("on Anthropic the first call carries 4096 and the retry carries the larger limit", async () => {
    persistProviderChoice("anthropic");
    stub([{ content: CUT_OFF, finish: "max_tokens" }, { content: '{"name":"whole"}', finish: "end_turn" }], anthropicReply);
    await expect(callJson(PROMPT, Schema, "test", "repair")).resolves.toEqual({ name: "whole" });
    expect(bodies.map((b) => b.max_tokens)).toEqual([4096, ANTHROPIC_MAX]);
    expect(ANTHROPIC_MAX).toBeGreaterThan(4096);
  });

  it("makes exactly two calls on two cut-offs, then ends in a plain Error that says the output was cut off and names the limit", async () => {
    persistProviderChoice("anthropic");
    stub([{ content: CUT_OFF, finish: "max_tokens" }], anthropicReply);
    let caught: unknown;
    try {
      await callJson(PROMPT, Schema, "change classification", "change_classification");
    } catch (err) {
      caught = err;
    }
    expect(bodies.length).toBe(2);
    expect((caught as Error).constructor).toBe(Error); // a plain Error, not the typed one: the CLI treats it as an expected failure
    expect((caught as Error).message).toContain("cut off");
    expect((caught as Error).message).toContain(String(ANTHROPIC_MAX));
    expect((caught as Error).message).toContain("Nothing was changed");
    expect((caught as Error).message).not.toContain("CUTOFF_MARKER");
  });

  it("the typed error carries the limit the call used", async () => {
    stub([{ content: CUT_OFF, finish: "length" }]);
    await expect(callLlm(PROMPT, "repair", "low", 1, undefined, { maxOutputTokens: OPENAI_MAX })).rejects.toMatchObject({
      name: "OutputTruncatedError",
      limit: OPENAI_MAX,
    });
    expect(bodies.length).toBe(1);
  });

  it("a cut-off call is paid for: its cost is in the budget and its row says 'truncated'", async () => {
    stub([{ content: CUT_OFF, finish: "length" }, { content: '{"name":"whole"}', finish: "stop" }]);
    await callJson(PROMPT, Schema, "test", "repair");
    const r = rows();
    expect(r.map((x) => x.status)).toEqual(["truncated", "ok"]);
    expect(r[0]!.output_tokens).toBe(5);
    expect(r[0]!.cost_usd).toBeGreaterThan(0);
    // Both calls' real usage is in the ledger, not the reservation: two tiny calls.
    const after = getBudgetSnapshot();
    expect(after).not.toBeNull();
    expect(after!.totalSpentUsd).toBeGreaterThan(0);
    expect(after!.totalSpentUsd).toBeLessThan(0.01);
    expect(after!.totalSpentUsd).toBeCloseTo(r[0]!.cost_usd + r[1]!.cost_usd, 10);
  });

  it("callLlm throws the typed error and does not refund the spend of the cut-off call", async () => {
    stub([{ content: CUT_OFF, finish: "length" }]);
    await expect(callLlm(PROMPT, "repair", "low")).rejects.toBeInstanceOf(OutputTruncatedError);
    expect(getBudgetSnapshot()!.totalSpentUsd).toBeGreaterThan(0);
    expect(rows().map((x) => x.status)).toEqual(["truncated"]); // one row, not a second 'provider_error' row from the failure path
  });

  it("a complete reply and a reply with no stop code take the unchanged one-call path", async () => {
    stub([{ content: '{"name":"a"}', finish: "stop" }]);
    await callJson(PROMPT, Schema, "test", "repair");
    stub([{ content: '{"name":"b"}' }]);
    await callJson(PROMPT, Schema, "test", "repair");
    expect(bodies.length).toBe(2);
    expect(rows().map((x) => x.status)).toEqual(["ok", "ok"]);
  });

  it("the format re-ask is unchanged: a complete reply that is not JSON is asked about once, with the notice", async () => {
    stub([{ content: "Sure! Here is the change", finish: "stop" }, { content: '{"name":"fixed"}', finish: "stop" }]);
    await expect(callJson(PROMPT, Schema, "test", "repair")).resolves.toEqual({ name: "fixed" });
    expect(bodies.length).toBe(2);
    expect(userText(bodies[1]!)).toContain("it was not valid JSON");
    expect(bodies[1]!.max_completion_tokens).toBeUndefined();
  });

  it("a refusal is only mapped in this package: it still takes the old format path (WP-2.1 gives it its own handling)", async () => {
    stub([{ content: "", finish: "content_filter" }, { content: '{"name":"x"}', finish: "stop" }]);
    await expect(callJson(PROMPT, Schema, "test", "repair")).resolves.toEqual({ name: "x" });
    expect(bodies.length).toBe(2);
  });

  it("after a cut-off retry that returns a whole but wrong-shaped reply, the format re-ask runs once, at the larger limit", async () => {
    stub([{ content: CUT_OFF, finish: "length" }, { content: '{"name": 5}', finish: "stop" }, { content: '{"name":"x"}', finish: "stop" }]);
    await expect(callJson(PROMPT, Schema, "test", "repair")).resolves.toEqual({ name: "x" });
    expect(bodies.length).toBe(3);
    expect(bodies[2]!.max_completion_tokens).toBe(OPENAI_MAX);
  });
});


describe("the retry ceiling for a model with no capability record (WP-1.1)", () => {
  it("falls back to the old 8,192 and sends it on the retry", async () => {
    process.env.PURIX_OPENAI_MODEL_LOW = "some-model-nobody-has-recorded";
    try {
      stub([{ content: CUT_OFF, finish: "length" }, { content: '{"name":"whole"}', finish: "stop" }]);
      await expect(callJson(PROMPT, Schema, "test", "repair")).resolves.toEqual({ name: "whole" });
      expect(UNKNOWN_MODEL_RETRY_MAX_OUTPUT_TOKENS).toBe(8192);
      expect(bodies[1]!.max_completion_tokens).toBe(8192);
    } finally {
      delete process.env.PURIX_OPENAI_MODEL_LOW;
    }
  });
});
