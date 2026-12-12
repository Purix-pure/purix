// WP-0.3: the call log gains a prompt version, the stop reason and the stated confidence, and the report can show retry rate, truncation
// rate and confidence against how the change ended. Offline; fixtures are written straight into a throwaway project store.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { closeDb, getDbCompat } from "../manifest/store.js";
import { recordEvent } from "../manifest/events.js";
import { withChange } from "../observe/change_context.js";
import {
  recordLlmCall, markLastCallOperation, buildCallReport, formatCallReport, promptVersion, confidenceBucket, type CallLogInput,
} from "./call_log.js";
import { persistProviderChoice } from "./providers.js";
import { callLlm } from "./classify.js";
import { safeRmSync } from "../platform/fs_retry.js";

let cwd: string, tmp: string;
beforeEach(() => { cwd = process.cwd(); tmp = mkdtempSync(join(tmpdir(), "purix-callwp03-")); process.chdir(tmp); });
afterEach(() => { closeDb(); process.chdir(cwd); safeRmSync(tmp); });

const base: CallLogInput = {
  callType: "change_classification", tier: "low", provider: "openai", model: "m", promptChars: 100, inputTokens: 30, outputTokens: 10,
  retry: false, latencyMs: 5, costUsd: 0.001, status: "ok",
};
const cols = (): string[] => (getDbCompat().query("PRAGMA table_info(llm_call_log)").all() as { name: string }[]).map((c) => c.name);

describe("an older store gains the new columns", () => {
  it("opens a store made before WP-0.3, adds prompt_version, stop_reason and verdict_confidence, and keeps the old row", () => {
    // The table exactly as it was before this change: change_id is there (it was added in the same way earlier), the three new columns are not.
    getDbCompat().run(`
      CREATE TABLE llm_call_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, created_at TEXT NOT NULL, call_type TEXT NOT NULL, tier TEXT NOT NULL,
        provider TEXT NOT NULL, model TEXT NOT NULL, est_input_tokens INTEGER NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL,
        cached_input_tokens INTEGER, retry INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER NOT NULL, cost_usd REAL NOT NULL, status TEXT NOT NULL,
        prompt_chars INTEGER NOT NULL, verdict_operation TEXT, change_id TEXT
      )`);
    getDbCompat().run(
      `INSERT INTO llm_call_log (session_id, created_at, call_type, tier, provider, model, est_input_tokens, input_tokens, output_tokens, retry, latency_ms, cost_usd, status, prompt_chars, verdict_operation)
       VALUES ('old', '2026-01-01T00:00:00.000Z', 'repair', 'low', 'openai', 'm', 10, 10, 5, 0, 7, 0.0001, 'ok', 40, 'bug_fix')`,
    );
    expect(cols()).not.toContain("prompt_version");

    const id = recordLlmCall({ ...base, promptVersion: "abcdef012345", stopReason: "truncated", status: "truncated" });
    expect(id).not.toBeNull();
    expect(cols()).toEqual(expect.arrayContaining(["prompt_version", "stop_reason", "verdict_confidence"]));

    const old = getDbCompat().query("SELECT * FROM llm_call_log WHERE session_id = 'old'").get() as Record<string, unknown>;
    expect(old.call_type).toBe("repair");
    expect(old.verdict_operation).toBe("bug_fix");
    expect(old.prompt_version).toBeNull();
    expect(old.stop_reason).toBeNull();
    expect(old.verdict_confidence).toBeNull();
    const fresh = getDbCompat().query("SELECT * FROM llm_call_log WHERE id = ?").get(id!) as Record<string, unknown>;
    expect(fresh).toMatchObject({ prompt_version: "abcdef012345", stop_reason: "truncated", status: "truncated" });
    // and the report still reads a store that holds both kinds of row
    expect(buildCallReport().totalCalls).toBe(2);
  });
});

describe("promptVersion", () => {
  const SYSTEM = "You are the Purix change classifier. Rules rules rules.";

  it("is 12 hex characters, the same for the same text, and different for a one-character change or a different name", () => {
    const v = promptVersion(SYSTEM, "change_classification");
    expect(v).toMatch(/^[0-9a-f]{12}$/);
    expect(promptVersion(SYSTEM, "change_classification")).toBe(v);
    expect(promptVersion(SYSTEM + ".", "change_classification")).not.toBe(v);
    expect(promptVersion(SYSTEM.replace("Rules", "rules"), "change_classification")).not.toBe(v);
    expect(promptVersion(SYSTEM, "repair")).not.toBe(v);
  });

  it("gives the same value in another process", () => {
    const here = promptVersion(SYSTEM, "change_classification");
    const mod = new URL("./call_log.ts", import.meta.url).href; // a file: URL, because import of a bare C:\ path fails on Windows
    const script = `import { promptVersion } from ${JSON.stringify(mod)}; process.stdout.write(promptVersion(${JSON.stringify(SYSTEM)}, "change_classification"));`;
    const out = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { encoding: "utf8", cwd: fileURLToPath(new URL("../..", import.meta.url)) });
    expect(out.status).toBe(0);
    expect(out.stdout).toBe(here);
  });
});

describe("callLlm records the prompt version and the stop reason", () => {
  let realFetch: typeof fetch;
  let savedKey: string | undefined;
  let log: typeof console.log;
  beforeEach(() => {
    realFetch = globalThis.fetch; log = console.log; console.log = () => {};
    savedKey = process.env.OPENAI_API_KEY; process.env.OPENAI_API_KEY = "sk-test";
    persistProviderChoice("openai");
  });
  afterEach(() => {
    globalThis.fetch = realFetch; console.log = log;
    if (savedKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = savedKey;
  });

  it("writes prompt_version from the system text and stop_reason from the reply; a bare-string prompt has no version", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 2 } }), { status: 200 })) as typeof fetch;
    await callLlm({ system: "SYSTEM TEXT", user: "u" }, "repair", "low");
    await callLlm("just a string", "repair", "low");
    const rows = getDbCompat().query("SELECT prompt_version, stop_reason FROM llm_call_log ORDER BY id").all() as { prompt_version: string | null; stop_reason: string | null }[];
    expect(rows[0]).toEqual({ prompt_version: promptVersion("SYSTEM TEXT", "repair"), stop_reason: "complete" });
    expect(rows[1]).toEqual({ prompt_version: null, stop_reason: "complete" });
  });

  it("a provider failure row still carries the prompt version", async () => {
    globalThis.fetch = (async () => new Response("bad key", { status: 401 })) as typeof fetch;
    await expect(callLlm({ system: "SYSTEM TEXT", user: "u" }, "repair", "low")).rejects.toThrow();
    const row = getDbCompat().query("SELECT status, prompt_version, stop_reason FROM llm_call_log").get() as Record<string, unknown>;
    expect(row).toEqual({ status: "provider_error", prompt_version: promptVersion("SYSTEM TEXT", "repair"), stop_reason: null });
  });
});

describe("no prompt or reply text in any column", () => {
  it("a canary in the system text, the reply and the operation field reaches no column (the version is a hash, the reason a word)", async () => {
    const CANARY = "CANARY-SYSTEM-0c9d7e11-secret-roadmap";
    const realFetch = globalThis.fetch; const log = console.log; console.log = () => {};
    const saved = process.env.OPENAI_API_KEY; process.env.OPENAI_API_KEY = "sk-test";
    persistProviderChoice("openai");
    try {
      globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { content: `reply ${CANARY}` }, finish_reason: `${CANARY} not an enum word` }], usage: { prompt_tokens: 3, completion_tokens: 2 } }), { status: 200 })) as typeof fetch;
      await callLlm({ system: `system ${CANARY}`, user: `user ${CANARY}` }, "change_classification", "low");
    } finally {
      globalThis.fetch = realFetch; console.log = log;
      if (saved === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = saved;
    }
    const all = getDbCompat().query("SELECT * FROM llm_call_log").all() as Record<string, unknown>[];
    expect(all.length).toBe(1);
    expect(JSON.stringify(all)).not.toContain("CANARY");
    expect(all[0]!.stop_reason).toBe("other");
  });
});

describe("markLastCallOperation stores the stated confidence", () => {
  it("writes it next to the operation, and ignores a number that is not finite", () => {
    recordLlmCall(base);
    markLastCallOperation("bug_fix", 0.82);
    recordLlmCall(base);
    markLastCallOperation("bug_fix", Number.NaN);
    recordLlmCall(base);
    markLastCallOperation("bug_fix");
    const r = getDbCompat().query("SELECT verdict_operation AS op, verdict_confidence AS c FROM llm_call_log ORDER BY id").all() as { op: string; c: number | null }[];
    expect(r).toEqual([{ op: "bug_fix", c: 0.82 }, { op: "bug_fix", c: null }, { op: "bug_fix", c: null }]);
  });
});

describe("the call report: retry rate, truncation rate, confidence against outcome", () => {
  /** One classification call made inside a change with the given id, with a stated confidence. */
  const call = (changeId: string, confidence: number, extra: Partial<CallLogInput> = {}) =>
    withChange(() => { recordLlmCall({ ...base, ...extra }); markLastCallOperation("bug_fix", confidence); }, changeId);

  it("counts cut-off and retried calls per call type", () => {
    recordLlmCall({ ...base, callType: "repair" });
    recordLlmCall({ ...base, callType: "repair", status: "truncated", stopReason: "truncated" });
    recordLlmCall({ ...base, callType: "repair", retry: true });
    recordLlmCall({ ...base, callType: "repair" });
    const row = buildCallReport().byType.find((t) => t.callType === "repair")!;
    expect(row.count).toBe(4);
    expect(row.truncatedShare).toBeCloseTo(0.25, 10);
    expect(row.retryShare).toBeCloseTo(0.25, 10);
    const text = formatCallReport(buildCallReport());
    expect(text).toContain("cut off");
    expect(text).toMatch(/repair\s+4\s+.*25\.0%/);
  });

  it("buckets stated confidence by how each change ended, joined on change id", () => {
    call("chg-aaaaaaaaaaaa", 0.9);   // above 0.75, landed
    call("chg-bbbbbbbbbbbb", 0.8);   // above 0.75, blocked
    call("chg-cccccccccccc", 0.5);   // middle, rolled back
    call("chg-dddddddddddd", 0.5);   // middle, no end event: did not land
    call("chg-eeeeeeeeeeee", 0.1);   // below 0.35, landed after a roll-back (landing wins)
    withChange(() => recordEvent("change_landed", { detail: { kind: "modify" } }), "chg-aaaaaaaaaaaa");
    withChange(() => recordEvent("policy_block", { detail: { source: "secret_scan" } }), "chg-bbbbbbbbbbbb");
    withChange(() => recordEvent("apply_rolled_back", { detail: { reason: "write failed" } }), "chg-cccccccccccc");
    withChange(() => { recordEvent("apply_rolled_back", { detail: {} }); recordEvent("change_landed", { detail: { kind: "modify" } }); }, "chg-eeeeeeeeeeee");
    recordLlmCall(base); markLastCallOperation("bug_fix", 0.6); // outside any change: cannot be joined

    const rep = buildCallReport();
    const by = Object.fromEntries(rep.confidenceByOutcome.map((r) => [r.bucket, r]));
    expect(by["above 0.75"]).toMatchObject({ count: 2, byOutcome: { landed: 1, blocked: 1 } });
    expect(by["0.35 to 0.75"]).toMatchObject({ count: 2, byOutcome: { rolled_back: 1, not_landed: 1 } });
    expect(by["below 0.35"]).toMatchObject({ count: 1, byOutcome: { landed: 1 } });
    expect(rep.confidenceWithoutChange).toBe(1);

    const text = formatCallReport(rep);
    expect(text).toContain("Stated confidence against how the change ended");
    expect(text).toMatch(/above 0\.75\s+2 call\(s\): landed 1, blocked 1/);
    expect(text).toContain("(not enough calls)");
    expect(text).toContain("1 call(s) stated a confidence outside any change");
  });

  it("bucket edges follow the gate numbers: 0.35 and 0.75 belong to the middle bucket", () => {
    expect(confidenceBucket(0.3499)).toBe("below 0.35");
    expect(confidenceBucket(0.35)).toBe("0.35 to 0.75");
    expect(confidenceBucket(0.75)).toBe("0.35 to 0.75");
    expect(confidenceBucket(0.7501)).toBe("above 0.75");
  });

  it("says 'unknown' rather than 'not landed' when the events table cannot be read", () => {
    call("chg-ffffffffffff", 0.9);
    getDbCompat().run("DROP TABLE IF EXISTS events");
    const rep = buildCallReport();
    expect(rep.confidenceByOutcome.find((r) => r.bucket === "above 0.75")!.byOutcome).toEqual({ unknown: 1 });
  });

  it("an empty log prints no confidence table", () => {
    const rep = buildCallReport();
    expect(rep.confidenceByOutcome.every((r) => r.count === 0)).toBe(true);
    expect(formatCallReport(rep)).not.toContain("Stated confidence");
  });
});
