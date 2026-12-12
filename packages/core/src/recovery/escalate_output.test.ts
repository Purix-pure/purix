// packages/core/src/recovery/escalate_output.test.ts
//
// Session K, task 5 (S1.6): pins what runEscalation prints, written BEFORE the refactor. Same harness as escalate_infrastructure.test.ts.
// (Original header, kept for the harness) A8-1: escalation uses the high-tier model, so it is the most expensive place to repeat an unfixable problem. A verification that
// could not run ends it at once, in a cached-fix replay and in every attempt. The number of attempts for ordinary code failures
// is unchanged and is asserted here too. Real prompts through escalateJudgeAndRepair; only the HTTP call and the sandbox verifier
// are stubbed. Tested on Linux against simulated payloads.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { closeDb, writeManifest } from "../manifest/store.js";
import { persistProviderChoice } from "../llm/providers.js";
import { listEvents } from "../manifest/events.js";
import { computeTaskSignature, promoteOperation } from "../manifest/library.js";
import { safeRmSync } from "../platform/fs_retry.js";
import { runEscalation } from "./escalate.js";
import type { ManifestEntry } from "../manifest/schema.js";
import type { SandboxVerificationResult } from "../sandbox/sandbox.js";

const fail = (reason: string): SandboxVerificationResult => ({ status: "fail", reason, idiomFindings: [] });
const notInstalled = (): SandboxVerificationResult => ({ status: "not_installed", reason: "TypeScript is not installed", actionHint: "Run: purix tools install typescript", idiomFindings: [] });
const labelled = (infrastructure: "timeout" | "output_limit"): SandboxVerificationResult => ({ status: "fail", reason: `check stopped: ${infrastructure}`, infrastructure, idiomFindings: [] });
const tscErr = (line: number) => `src/a.ts(${line},14): error TS2322: Type 'string' is not assignable to type 'number'.`;

function entry(id: string, files: string[]): ManifestEntry {
  return {
    component_id: id, component_type: "module", current_version: 1, schema_version: 5,
    parts: { tools: [], config: {} }, files, depends_on: [], depended_on_by: [], version_history: [],
    verification_status: "pass", last_synced_hash: "h",
  } as unknown as ManifestEntry;
}

let root: string;
let prevCwd: string;
let realFetch: typeof fetch;
let log: typeof console.log;
let savedKey: string | undefined;
let savedStop: string | undefined;
let prompts: number;
let printed: string[] = [];
let replies: object[];

const verdict = (oldText: string, newText: string) => ({
  edits: [{ path: "src/a.ts", kind: "prompt_text", old_text: oldText, new_text: newText }],
  reasoning: "try", is_new_capability: false, suspicious_injected_instruction: false,
});

beforeEach(() => {
  prevCwd = process.cwd();
  root = realpathSync(mkdtempSync(join(tmpdir(), "purix-esc-infra-")));
  execFileSync("git", ["init", "-q"], { cwd: root });
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "package.json"), '{"name":"t","type":"module"}');
  writeFileSync(join(root, "src/a.ts"), "export const a = 1;\nexport const b = 2;\n");
  process.chdir(root);
  realFetch = globalThis.fetch;
  log = console.log;
  printed = [];
  console.log = (...a: unknown[]) => { printed.push(a.map(String).join(" ")); };
  savedKey = process.env.OPENAI_API_KEY;
  savedStop = process.env.PURIX_HEAL_EARLY_STOP;
  delete process.env.PURIX_HEAL_EARLY_STOP;
  process.env.OPENAI_API_KEY = "sk-test";
  persistProviderChoice("openai");
  prompts = 0;
  replies = [];
  writeManifest(entry("alpha", ["src/a.ts"]));
  globalThis.fetch = async () => {
    prompts++;
    const reply = replies[Math.min(prompts - 1, replies.length - 1)]!;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { status: 200 });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.log = log;
  if (savedKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = savedKey;
  if (savedStop === undefined) delete process.env.PURIX_HEAL_EARLY_STOP; else process.env.PURIX_HEAL_EARLY_STOP = savedStop;
  closeDb();
  process.chdir(prevCwd);
  safeRmSync(root);
});

const original = [{ path: "src/a.ts", content: "export const a = 1;\nexport const b = 2;\n" }];


const pass = (): SandboxVerificationResult => ({ status: "pass", isolation: "bubblewrap", testCounts: { passed: 1, failed: 0, skipped: 0 } } as unknown as SandboxVerificationResult);

const noCost = (lines: string[]) => lines.filter((l) => !l.startsWith("  [cost:"));
const HEAD = '\n⤴ Escalating "alpha" (§6.3) — high-tier model, real cost, should stay rare.';
const TAIL = "\n🛑 Escalation capped at 2 attempts — handing back to you. No real files were touched.";
const TSC = "src/a.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.";

describe("runEscalation: printed lines are pinned (S1.6)", () => {
  it("capped after two failed attempts: the exact lines, and the same lines come back as data", async () => {
    replies = [verdict("a = 1", "a = 2"), verdict("a = 2", "a = 3")];
    const res = await runEscalation("alpha", "update_prompt_text", "set a", original, tscErr(1), root, { verify: () => fail(tscErr(1)) });
    const expected = [HEAD, "\n  Escalation attempt 1/2...", "   Reasoning: try", `   ❌ still failing: ${TSC}`, "\n  Escalation attempt 2/2...", "   Reasoning: try", `   ❌ still failing: ${TSC}`, TAIL];
    expect(noCost(printed)).toEqual(expected);
    expect(noCost(res.output ?? [])).toEqual(expected);
  });

  it("edits that do not apply: the exact lines, and the same lines come back as data", async () => {
    replies = [verdict("not in file", "x"), verdict("still not", "y")];
    const res = await runEscalation("alpha", "update_prompt_text", "set a", original, tscErr(1), root, { verify: () => fail(tscErr(1)) });
    const why = "   ❌ edits didn't apply: src/a.ts: anchor text not found in file (no similar region found)";
    const expected = [HEAD, "\n  Escalation attempt 1/2...", "   Reasoning: try", why, "\n  Escalation attempt 2/2...", "   Reasoning: try", why, TAIL];
    expect(noCost(printed)).toEqual(expected);
    expect(noCost(res.output ?? [])).toEqual(expected);
  });

  it("an injected emit receives every line and the default printer stays quiet", async () => {
    replies = [verdict("a = 1", "a = 2"), verdict("a = 2", "a = 3")];
    const got: string[] = [];
    const res = await runEscalation("alpha", "update_prompt_text", "set a", original, tscErr(1), root, { verify: () => fail(tscErr(1)), emit: (l: string) => got.push(l) });
    expect(got[0]).toBe(HEAD);
    expect(got.at(-1)).toBe(TAIL);
    expect(noCost(printed).includes(HEAD)).toBe(false);
    expect(res.output).toEqual(got);
  });
});
