// Tests for scripts/calibrate-tokens.ts. The call-log fixture is made by the real recordLlmCall in a throwaway project, so the script is read
// against the real table. The count endpoint is a stub function; nothing here makes a network call or needs a key.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { closeDb, storeDirectory } from "../packages/core/src/manifest/store.ts";
import { recordLlmCall } from "../packages/core/src/llm/call_log.ts";
import { safeRmSync } from "../packages/core/src/platform/fs_retry.ts";
import { collectSamples, countTokens, familyOf, kindOfFile, main, measureSamples, readCallLogRows, statOf, summarizeCallLog, type FetchLike } from "./calibrate-tokens.ts";

let cwd: string, tmp: string;
beforeEach(() => {
  cwd = process.cwd();
  tmp = mkdtempSync(join(tmpdir(), "purix-calibrate-"));
  process.chdir(tmp);
});
afterEach(() => {
  closeDb();
  process.chdir(cwd);
  safeRmSync(tmp);
});

const log = (over: Partial<Parameters<typeof recordLlmCall>[0]> = {}) =>
  recordLlmCall({ callType: "change_classification", tier: "low", provider: "anthropic", model: "claude-haiku-4-5-20251001", promptChars: 3500, inputTokens: 1000, outputTokens: 50, retry: false, latencyMs: 10, costUsd: 0, status: "ok", ...over });

/** 12 usable rows at 3.5 and 4.0 chars per token, plus rows that must be left out, plus a 4-row group that is too small. */
function fixtureDb(): string {
  for (let i = 0; i < 6; i++) log({ promptChars: 3500, inputTokens: 1000 }); // 3.5
  for (let i = 0; i < 6; i++) log({ promptChars: 4000, inputTokens: 1000 }); // 4.0
  for (let i = 0; i < 4; i++) log({ model: "claude-sonnet-5-5", promptChars: 3000, inputTokens: 1000 }); // too few
  log({ status: "provider_error", inputTokens: 0 });
  log({ status: "timeout", inputTokens: 0 });
  log({ cachedInputTokens: 400 });
  log({ callType: "intent_refinement", provider: "openai", model: "gpt-x-2025-10-01", promptChars: 700, inputTokens: 100 });
  closeDb();
  return join(storeDirectory(), "manifest.db");
}

describe("familyOf and kindOfFile", () => {
  it("drops only a trailing date stamp", () => {
    expect(familyOf("claude-haiku-4-5-20251001")).toBe("claude-haiku-4-5");
    expect(familyOf("gpt-x-2025-10-01")).toBe("gpt-x");
    expect(familyOf("claude-sonnet-5-5")).toBe("claude-sonnet-5-5");
    expect(familyOf("custom-model")).toBe("custom-model");
  });
  it("splits by extension and leaves the rest alone", () => {
    expect(kindOfFile("a/b.ts")).toBe("code");
    expect(kindOfFile("a/b.PY")).toBe("code");
    expect(kindOfFile("README.md")).toBe("prose");
    expect(kindOfFile("notes.txt")).toBe("prose");
    expect(kindOfFile("data.json")).toBe(null);
    expect(kindOfFile("Makefile")).toBe(null);
  });
});

describe("statOf", () => {
  const pairs = (ratios: number[]) => ratios.map((r) => ({ chars: r * 100, tokens: 100 }));
  it("says not enough under the minimum and gives no figure", () => {
    const s = statOf(pairs([3, 4, 5, 3, 4, 5, 3, 4, 5]), 10);
    expect(s).toMatchObject({ n: 9, enough: false, pooledCharsPerToken: null, medianCharsPerToken: null });
  });
  it("computes pooled, median, min and max at exactly the minimum", () => {
    const s = statOf(pairs([3, 3, 3, 3, 3, 4, 4, 4, 4, 5]), 10);
    expect(s.enough).toBe(true);
    expect(s.pooledCharsPerToken).toBeCloseTo(3.6, 10);
    expect(s.medianCharsPerToken).toBe(3.5);
    expect([s.minCharsPerToken, s.maxCharsPerToken]).toEqual([3, 5]);
  });
  it("pooled differs from the median when sizes differ", () => {
    const rows = [...Array.from({ length: 9 }, () => ({ chars: 100, tokens: 50 })), { chars: 10000, tokens: 5000 / 1.5 }];
    const s = statOf(rows, 10);
    expect(s.medianCharsPerToken).toBe(2);
    expect(s.pooledCharsPerToken).toBeCloseTo(10900 / (450 + 5000 / 1.5), 10);
  });
});

describe("the call log fixture, written by the real recordLlmCall", () => {
  it("reads usable rows and counts what it leaves out", () => {
    const { rows, excluded } = readCallLogRows(fixtureDb());
    expect(rows.length).toBe(17);
    expect(excluded).toEqual({ providerError: 2, cached: 1, noSize: 0 });
  });
  it("prints ratios per provider, family and call type, and 'not enough samples' under 10", () => {
    const db = fixtureDb();
    const { rows } = readCallLogRows(db);
    const groups = summarizeCallLog(rows, 10);
    const haiku = groups.find((g) => g.family === "claude-haiku-4-5" && g.callType === "change_classification")!;
    expect(haiku.stat.n).toBe(12);
    expect(haiku.stat.pooledCharsPerToken).toBeCloseTo(3.75, 10);
    expect(haiku.stat.medianCharsPerToken).toBeCloseTo(3.75, 10);
    expect([haiku.stat.minCharsPerToken, haiku.stat.maxCharsPerToken]).toEqual([3.5, 4]);
    // est = ceil(chars / 3.5): 1000 for the 3500-char rows, 1143 for the 4000-char rows, so actual 12000 over estimate 12858
    expect(haiku.stat.actualOverEstimate).toBeCloseTo(12000 / (6 * 1000 + 6 * 1143), 10);
    expect(groups.find((g) => g.family === "claude-sonnet-5-5")!.stat).toMatchObject({ n: 4, enough: false });
    expect(groups.find((g) => g.provider === "openai")!.family).toBe("gpt-x");
  });
  it("opens the database read-only: the file is byte-identical afterwards", () => {
    const db = fixtureDb();
    const sha = () => createHash("sha256").update(readFileSync(db)).digest("hex");
    const before = sha();
    readCallLogRows(db);
    expect(sha()).toBe(before);
  });
  it("names a missing file and a database with no log table", () => {
    expect(() => readCallLogRows(join(tmp, "nope.db"))).toThrow(/no database at/);
    const empty = join(tmp, "empty.db");
    const d = new DatabaseSync(empty);
    d.exec("CREATE TABLE other (x INTEGER)");
    d.close();
    expect(() => readCallLogRows(empty)).toThrow(/no llm_call_log table/);
  });
});

/** A stub endpoint: tokens = ceil(chars / ratio), and it records what it was sent. */
function stub(ratio: number, seen: { url: string; headers: Record<string, string>; body: any }[] = []): FetchLike {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ url, headers: init.headers, body });
    const chars = (body.messages[0].content as string).length;
    return { status: 200, json: async () => ({ input_tokens: Math.ceil(chars / ratio) }), text: async () => "" };
  };
}

describe("countTokens", () => {
  it("sends the documented endpoint, body and the chosen auth header", async () => {
    const seen: any[] = [];
    const a = await countTokens(stub(4, seen), { key: "KEY-1", auth: "bearer", version: "2026-10-21" }, "claude-x", "hello world!");
    expect(a).toEqual({ ok: true, tokens: 3 });
    expect(seen[0].url).toBe("https://api.anthropic.com/v1/messages/count_tokens");
    expect(seen[0].headers).toMatchObject({ Authorization: "Bearer KEY-1", "anthropic-version": "2026-10-21", "Content-Type": "application/json" });
    expect(seen[0].body).toEqual({ model: "claude-x", messages: [{ role: "user", content: "hello world!" }] });
    await countTokens(stub(4, seen), { key: "KEY-1", auth: "x-api-key", version: "2023-06-01" }, "claude-x", "hi");
    expect(seen[1].headers["x-api-key"]).toBe("KEY-1");
    expect(seen[1].headers.Authorization).toBeUndefined();
    expect(seen[1].headers["anthropic-version"]).toBe("2023-06-01");
  });
  it("returns an error that never contains the key", async () => {
    const leak: FetchLike = async () => ({ status: 401, json: async () => ({}), text: async () => "bad credential KEY-SECRET-9" });
    const r = await countTokens(leak, { key: "KEY-SECRET-9", auth: "bearer", version: "v" }, "m", "t");
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("KEY-SECRET-9");
    expect(JSON.stringify(r)).toContain("HTTP 401");
    const thrown: FetchLike = async () => { throw new Error("socket to KEY-SECRET-9 closed"); };
    expect(JSON.stringify(await countTokens(thrown, { key: "KEY-SECRET-9", auth: "bearer", version: "v" }, "m", "t"))).not.toContain("KEY-SECRET-9");
  });
  it("rejects an answer without a positive input_tokens", async () => {
    const odd = (body: unknown): FetchLike => async () => ({ status: 200, json: async () => body, text: async () => "" });
    for (const b of [{}, { input_tokens: 0 }, { input_tokens: "5" }, { input_tokens: -1 }]) {
      expect((await countTokens(odd(b), { key: "k", auth: "bearer", version: "v" }, "m", "t")).ok).toBe(false);
    }
  });
});

function sampleTree(): string {
  const dir = join(tmp, "samples");
  mkdirSync(join(dir, "sub"), { recursive: true });
  mkdirSync(join(dir, "node_modules"));
  mkdirSync(join(dir, ".hidden"));
  for (let i = 0; i < 12; i++) writeFileSync(join(dir, `code${i}.ts`), `export const v${i} = ${i}; // ${"x".repeat(60 + i)}\n`);
  for (let i = 0; i < 12; i++) writeFileSync(join(dir, "sub", `doc${i}.md`), `Sentence number ${i} about nothing in particular. ${"word ".repeat(20 + i)}\n`);
  writeFileSync(join(dir, "data.json"), "{}");
  writeFileSync(join(dir, "empty.ts"), "");
  writeFileSync(join(dir, "huge.txt"), "a".repeat(200_001));
  writeFileSync(join(dir, "node_modules", "skip.ts"), "x");
  writeFileSync(join(dir, ".hidden", "skip.ts"), "x");
  return dir;
}

describe("collectSamples", () => {
  it("collects code and prose, skips other types, empty, huge, hidden and node_modules files, and honours the per-kind limit", () => {
    const { samples, skipped } = collectSamples(sampleTree(), 10);
    expect(samples.filter((s) => s.kind === "code").length).toBe(10);
    expect(samples.filter((s) => s.kind === "prose").length).toBe(10);
    expect(skipped).toEqual({ otherType: 1, empty: 1, tooLarge: 1, overLimit: 4 });
    expect(samples.every((s) => s.text.length === s.chars)).toBe(true);
  });
});

describe("measureSamples", () => {
  it("measures every file per model and kind", async () => {
    const { samples } = collectSamples(sampleTree(), 50);
    const r = await measureSamples(stub(4), { key: "k", auth: "bearer", version: "v" }, ["m1", "m2"], samples, 10);
    expect(r.groups.map((g) => `${g.model}/${g.kind}/${g.stat.n}`)).toEqual(["m1/code/12", "m1/prose/12", "m2/code/12", "m2/prose/12"]);
    for (const g of r.groups) expect(g.stat.pooledCharsPerToken!).toBeGreaterThan(3.9);
  });
  it("stops a model after its first failure but carries on with the next", async () => {
    const { samples } = collectSamples(sampleTree(), 50);
    let calls = 0;
    const f: FetchLike = async (_u, init) => {
      calls++;
      const model = JSON.parse(init.body).model;
      return model === "bad" ? { status: 400, json: async () => ({}), text: async () => "unknown model" } : { status: 200, json: async () => ({ input_tokens: 10 }), text: async () => "" };
    };
    const r = await measureSamples(f, { key: "KEY-LONG-0001", auth: "bearer", version: "v" }, ["bad", "good"], samples, 10);
    expect(r.errors).toEqual([{ model: "bad", error: "HTTP 400: unknown model" }]);
    expect(calls).toBe(1 + samples.length);
  });
});

describe("main", () => {
  const run = async (argv: string[], env: Record<string, string | undefined>, f: FetchLike) => {
    let out = "";
    const code = await main(argv, env, f, (s) => (out += s));
    return { code, out };
  };
  const neverCalled: FetchLike = async () => {
    throw new Error("the endpoint must not be called");
  };

  it("with no key it makes no call and says so", async () => {
    const db = fixtureDb();
    const r = await run(["--db", db, "--samples", sampleTree(), "--models", "m1"], {}, neverCalled);
    expect(r.code).toBe(0);
    expect(r.out).toContain("ANTHROPIC_API_KEY is not set in the environment, so no call was made");
    expect(r.out).toContain("| anthropic | claude-haiku-4-5 | change_classification | 12 | 3.75 | 3.75 (3.50 to 4.00) | 0.933 |");
    expect(r.out).toContain("| anthropic | claude-sonnet-5-5 | change_classification | 4 | not enough samples |");
  });
  it("with no --samples the endpoint section is off and no call is made, even with a key in the environment", async () => {
    const r = await run(["--db", fixtureDb()], { ANTHROPIC_API_KEY: "KEY-9" }, neverCalled);
    expect(r.out).toContain("no --samples directory was given");
  });
  it("with a key and samples it counts through the stub, prints per-model code and prose rows, and never prints the key", async () => {
    const r = await run(["--db", fixtureDb(), "--samples", sampleTree(), "--models", "m1,m2", "--auth", "x-api-key"], { ANTHROPIC_API_KEY: "KEY-9-SECRET" }, stub(3));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/\| m1 \| code \| 12 \| \d\.\d\d \|/);
    expect(r.out).toMatch(/\| m2 \| prose \| 12 \| \d\.\d\d \|/);
    expect(r.out).not.toContain("KEY-9-SECRET");
  });
  it("prints not enough samples for sample groups under the minimum", async () => {
    const r = await run(["--db", fixtureDb(), "--samples", sampleTree(), "--models", "m1", "--min-samples", "13"], { ANTHROPIC_API_KEY: "k" }, stub(3));
    expect(r.out).toContain("| m1 | code | 12 | not enough samples | not enough samples |");
  });
  it("reports an unreadable database in the output instead of crashing, and exits 1 when nothing else ran", async () => {
    const r = await run(["--db", join(tmp, "absent.db")], {}, neverCalled);
    expect(r.out).toContain("Not read: no database at");
    expect(r.code).toBe(1);
  });
  it("refuses bad flags with exit 2 and makes no call", async () => {
    for (const argv of [["--samples", "x"], ["--min-samples", "0"], ["--auth", "basic"], ["--frobnicate"], ["--max-files", "1.5"]]) {
      expect((await run(argv, { ANTHROPIC_API_KEY: "k" }, neverCalled)).code).toBe(2);
    }
  });
  it("--json prints parseable JSON", async () => {
    const r = await run(["--db", fixtureDb(), "--json"], {}, neverCalled);
    expect(JSON.parse(r.out).callLog.total).toBe(17);
  });
});
