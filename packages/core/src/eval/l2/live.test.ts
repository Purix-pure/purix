// WP-0.1: the live runner, driven through the REAL classifyModification / classifyRepair / callJson / call log / budget with a stubbed network.
// Proves what the plan asks to be confirmed: the eval runs in a throwaway project, so a real project's budget ledger and call log are untouched.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, getDbCompat } from "../../manifest/store.js";
import { classifyModification, classifyRepair } from "../../llm/classify.js";
import { persistProviderChoice } from "../../llm/providers.js";
import { getBudgetSnapshot } from "../../llm/budget.js";
import { recordLlmCall } from "../../llm/call_log.js";
import { safeRmSync } from "../../platform/fs_retry.js";
import { loadCases } from "./loader.js";
import { loadReference } from "./dry.js";
import { makeLiveRunCase, errorClassOf, type LiveDeps } from "./live.js";
import { runL2 } from "./runner.js";

const cases = loadCases();
const ref = loadReference();
const byId = (id: string) => cases.find((c) => c.id === id)!;

let cwd: string, projectDir: string, evalDir: string, realFetch: typeof fetch, log: typeof console.log, savedKey: string | undefined;
let bodies: Record<string, any>[];
let notes: (string | undefined)[];
let applied: (Record<string, string> | undefined)[];
let restored: number;

const reply = (content: string, finish = "stop") =>
  new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: 1000, completion_tokens: 100 } }), { status: 200 });
const verdictJson = (id: string) => {
  const r = ref[id]!;
  return JSON.stringify({ reasoning: "r", operation: r.operation, contract_changing: false, confidence: r.confidence ?? 0.9, edits: r.edits, suspicious_injected_instruction: false });
};

const deps = (): LiveDeps => ({
  classify: (id, instruction, files) => classifyModification(id, instruction, files),
  repair: (id, op, files, failure, attempt) => classifyRepair(id, op, files, failure, attempt),
  applySettings: (s) => { applied.push(s); return () => { restored++; }; },
  writeProjectNotes: (n) => { notes.push(n); },
});

beforeEach(() => {
  cwd = process.cwd();
  projectDir = mkdtempSync(join(tmpdir(), "purix-l2-project-"));
  evalDir = mkdtempSync(join(tmpdir(), "purix-l2-eval-"));
  realFetch = globalThis.fetch; log = console.log; console.log = () => {};
  savedKey = process.env.OPENAI_API_KEY; process.env.OPENAI_API_KEY = "sk-test";
  bodies = []; notes = []; applied = []; restored = 0;
  process.chdir(projectDir);
  persistProviderChoice("openai");
});
afterEach(() => {
  globalThis.fetch = realFetch; console.log = log;
  if (savedKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = savedKey;
  closeDb(); process.chdir(cwd); safeRmSync(projectDir); safeRmSync(evalDir);
});

const inEvalDir = async <T>(f: () => Promise<T>): Promise<T> => {
  closeDb(); process.chdir(evalDir); persistProviderChoice("openai");
  try { return await f(); } finally { closeDb(); process.chdir(projectDir); }
};

describe("live runner", () => {
  it("measures tokens, cost and calls from the call log, and applies and undoes the configuration around each case", async () => {
    const c = byId("cls-config-retries");
    globalThis.fetch = (async (_u: unknown, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return reply(verdictJson(c.id)); }) as typeof fetch;
    const run = makeLiveRunCase(deps());
    const r = await inEvalDir(() => runL2({ cases: [c], configs: [{ id: "t", settings: { X: "1" } }], trials: 1, runCase: run, budgetUsd: 1, estimateUsd: () => 0.01 }));
    expect(r.records[0]).toMatchObject({ passed: true, calls: 1, retries: 0, truncations: 0, inputTokens: 1000, outputTokens: 100, stopReasons: ["complete"], operation: "update_config_value", statedConfidence: 0.9 });
    expect(r.records[0]!.costUsd).toBeGreaterThan(0);
    expect(r.spentUsd).toBeCloseTo(r.records[0]!.costUsd, 12);
    expect(applied).toEqual([{ X: "1" }]);
    expect(restored).toBe(1);
    expect(notes).toEqual([undefined]);
  });

  it("a cut-off reply is retried by the real callJson and shows as a truncation and a second call", async () => {
    const c = byId("cls-config-retries");
    let n = 0;
    globalThis.fetch = (async (_u: unknown, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return n++ === 0 ? reply('{"reasoning":"cut', "length") : reply(verdictJson(c.id)); }) as typeof fetch;
    const r = await inEvalDir(() => runL2({ cases: [c], configs: [{ id: "t" }], trials: 1, runCase: makeLiveRunCase(deps()), budgetUsd: 1, estimateUsd: () => 0.01 }));
    expect(r.records[0]).toMatchObject({ passed: true, calls: 2, retries: 1, truncations: 1, stopReasons: ["truncated", "complete"] });
    expect(bodies.length).toBe(2);
  });

  it("a repair case goes through classifyRepair", async () => {
    const c = byId("rep-typo-variable");
    globalThis.fetch = (async (_u: unknown, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return reply(JSON.stringify({ reasoning: "r", edits: ref[c.id]!.edits })); }) as typeof fetch;
    const r = await inEvalDir(() => runL2({ cases: [c], configs: [{ id: "t" }], trials: 1, runCase: makeLiveRunCase(deps()), budgetUsd: 1, estimateUsd: () => 0.01 }));
    expect(r.records[0]).toMatchObject({ kind: "repair", passed: true, calls: 1 });
    expect(JSON.stringify(bodies[0])).toContain("Cannot find name");
  });

  it("an unreadable reply ends as a 'format' error with no reply text anywhere in the record", async () => {
    const CANARY = "CANARY-L2-LIVE-3fa2b1-private";
    globalThis.fetch = (async () => reply(`Sure thing! ${CANARY}`)) as typeof fetch;
    const r = await inEvalDir(() => runL2({ cases: [byId("cls-config-retries")], configs: [{ id: "t" }], trials: 1, runCase: makeLiveRunCase(deps()), budgetUsd: 1, estimateUsd: () => 0.01 }));
    expect(r.records[0]).toMatchObject({ status: "error", errorClass: "format", passed: false, calls: 2 });
    expect(JSON.stringify(r.records)).not.toContain("CANARY");
  });

  it("project notes are handed to the project writer", async () => {
    const c = { ...byId("cls-config-retries"), projectNotes: "## Constraints\nNever raise retries above 5.\n" };
    globalThis.fetch = (async () => reply(verdictJson(c.id))) as typeof fetch;
    await inEvalDir(() => runL2({ cases: [c], configs: [{ id: "t" }], trials: 1, runCase: makeLiveRunCase(deps()), budgetUsd: 1, estimateUsd: () => 0.01 }));
    expect(notes).toEqual([c.projectNotes]);
  });

  it("the eval's spend and call log stay in the throwaway project: a real project's ledger and call log are untouched", async () => {
    // A "real" project with some history of its own.
    recordLlmCall({ callType: "repair", tier: "low", provider: "openai", model: "m", promptChars: 10, inputTokens: 1, outputTokens: 1, retry: false, latencyMs: 1, costUsd: 0.001, status: "ok" });
    const before = { budget: getBudgetSnapshot(), rows: (getDbCompat().query("SELECT COUNT(*) AS n FROM llm_call_log").get() as { n: number }).n };
    expect(before.rows).toBe(1);

    const c = byId("cls-config-retries");
    globalThis.fetch = (async () => reply(verdictJson(c.id))) as typeof fetch;
    const r = await inEvalDir(async () => {
      const out = await runL2({ cases: [c, byId("cls-config-timeout")], configs: [{ id: "t" }], trials: 1, runCase: makeLiveRunCase(deps()), budgetUsd: 1, estimateUsd: () => 0.01 });
      const inside = getBudgetSnapshot();
      expect(inside!.totalSpentUsd).toBeGreaterThan(0); // the eval's own ledger did record spend...
      return out;
    });
    expect(r.records.length).toBe(2);

    closeDb(); // ...and the real project, reopened, shows exactly what it showed before.
    const after = { budget: getBudgetSnapshot(), rows: (getDbCompat().query("SELECT COUNT(*) AS n FROM llm_call_log").get() as { n: number }).n };
    expect(after.rows).toBe(before.rows);
    expect(after.budget).toEqual(before.budget);
  });
});

describe("errorClassOf", () => {
  const row = (status: string) => ({ status, input_tokens: 0, output_tokens: 0, cost_usd: 0, stop_reason: null });
  it("reads the call-log status first, then the error's wording", () => {
    expect(errorClassOf(new Error("x"), [row("ok"), row("truncated")])).toBe("truncated");
    expect(errorClassOf(new Error("x"), [row("format_error")])).toBe("format");
    expect(errorClassOf(new Error("x"), [row("provider_error")])).toBe("provider");
    expect(errorClassOf(new Error("x"), [row("timeout")])).toBe("provider");
    expect(errorClassOf(new Error("The model's repair reply was cut off at the output limit"), [])).toBe("truncated");
    expect(errorClassOf(new Error("the reply was not valid JSON"), [])).toBe("format");
    expect(errorClassOf(new Error("anything else"), [])).toBe("other");
    expect(errorClassOf("not an error object", [])).toBe("other");
  });
});
