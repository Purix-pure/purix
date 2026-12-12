// packages/core/src/recovery/heal_output.test.ts
//
// S1.6, the rest (round 5, session N2): pins what runSelfHealingLoop prints, written BEFORE the change that makes it return those lines instead
// of printing them from inside core (the same change session K made for escalation). The first group is the pin: it passes on the old code and
// must pass unchanged on the new. The second group is the new behaviour: the same lines come back in `output`, and go to `emit` when given.
// Stubs: the model call and the sandbox verifier. Linux, no real model.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { runSelfHealingLoop, type HealDeps } from "./heal.js";
import { closeDb } from "../manifest/store.js";
import { safeRmSync } from "../platform/fs_retry.js";
import type { SandboxVerificationResult } from "../sandbox/sandbox.js";
import type { CompiledFileChange } from "../verify/compile.js";

const fail = (reason: string): SandboxVerificationResult => ({ status: "fail", reason, idiomFindings: [] });
const passed = (): SandboxVerificationResult => ({ status: "pass", isolation: "none", idiomFindings: [] }) as unknown as SandboxVerificationResult;
const tscErr = (line: number) => `src/a.ts(${line},14): error TS2322: Type 'string' is not assignable to type 'number'.`;
const src = (n: number): string => `export const a = ${n};\n`;
const original = [{ path: "src/a.ts", content: src(1) }];
const firstAttempt: CompiledFileChange[] = [{ path: "src/a.ts", new_content: src(10) }];

let root: string;
let prevCwd: string;
let log: typeof console.log;
let printed: string[];

beforeEach(() => {
  prevCwd = process.cwd();
  root = realpathSync(mkdtempSync(join(tmpdir(), "purix-heal-out-")));
  execFileSync("git", ["init", "-q"], { cwd: root });
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "package.json"), '{"name":"t","type":"module"}');
  writeFileSync(join(root, "src/a.ts"), src(1));
  process.chdir(root);
  log = console.log;
  printed = [];
  console.log = (...a: unknown[]) => void printed.push(a.map(String).join(" "));
});
afterEach(() => {
  console.log = log;
  closeDb();
  process.chdir(prevCwd);
  safeRmSync(root);
});

const repair = (from: number, to: number) => ({ reasoning: `${from} to ${to}`, edits: [{ path: "src/a.ts", kind: "prompt_text" as const, old_text: `a = ${from}`, new_text: `a = ${to}` }], suspicious_injected_instruction: false });
const classifyStub = (...replies: (ReturnType<typeof repair> | Error)[]): HealDeps["classifyRepair"] => {
  let i = 0;
  return (async () => {
    const r = replies[Math.min(i++, replies.length - 1)]!;
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as HealDeps["classifyRepair"];
};

describe("what runSelfHealingLoop prints (the pin)", () => {
  it("a repair that passes at the first attempt", async () => {
    const res = await runSelfHealingLoop("alpha", "update_prompt_text", original, firstAttempt, tscErr(1), root, { classifyRepair: classifyStub(repair(10, 11)), verify: passed });
    expect(res.ok).toBe(true);
    expect(printed).toEqual(["\n🩹 Self-healing attempt 1/3...", "   Reasoning: 10 to 11", "   ✅ attempt 1 passes verification."]);
  });

  it("three failing rounds, then the cap", async () => {
    let n = 0;
    const res = await runSelfHealingLoop("alpha", "update_prompt_text", original, firstAttempt, tscErr(1), root, { classifyRepair: classifyStub(repair(10, 11), repair(11, 12), repair(12, 13)), verify: () => fail(tscErr(2 + n++)) });
    expect(res.ok).toBe(false);
    expect(printed).toEqual([
      "\n🩹 Self-healing attempt 1/3...", "   Reasoning: 10 to 11", `   ❌ still failing: ${tscErr(2)}`,
      "\n🩹 Self-healing attempt 2/3...", "   Reasoning: 11 to 12", `   ❌ still failing: ${tscErr(3)}`,
      "\n🩹 Self-healing attempt 3/3...", "   Reasoning: 12 to 13", `   ❌ still failing: ${tscErr(4)}`,
      "\n🛑 Self-healing capped at 3 attempts — handing back to you. No real files were touched.",
    ]);
  });

  it("a model call that throws costs a round and says why", async () => {
    const res = await runSelfHealingLoop("alpha", "update_prompt_text", original, firstAttempt, tscErr(1), root, { classifyRepair: classifyStub(new Error("boom")), verify: passed });
    expect(res.ok).toBe(false);
    expect(printed.filter((l) => l.startsWith("   ❌"))).toEqual(Array(3).fill("   ❌ repair classification threw: boom"));
    expect(printed.at(-1)).toBe("\n🛑 Self-healing capped at 3 attempts — handing back to you. No real files were touched.");
  });

  it("edits that do not apply are named", async () => {
    const res = await runSelfHealingLoop("alpha", "update_prompt_text", original, firstAttempt, tscErr(1), root, { classifyRepair: classifyStub(repair(77, 78)), verify: passed });
    expect(res.ok).toBe(false);
    expect(printed[1]).toBe("   Reasoning: 77 to 78");
    expect(printed[2]).toMatch(/^   ❌ repair edits didn't apply: /);
  });

  it("a round that puts the failing state back stops with the oscillation line", async () => {
    const res = await runSelfHealingLoop("alpha", "update_prompt_text", original, firstAttempt, tscErr(1), root, { classifyRepair: classifyStub(repair(10, 11), repair(11, 10)), verify: () => fail(tscErr(2)) });
    expect(res.ok).toBe(false);
    expect(printed.at(-1)).toMatch(/^   🔁 /);
    expect(printed).toHaveLength(6); // attempt, reasoning, still failing; attempt, reasoning, oscillation
  });
});

describe("the lines come back in the result (new)", () => {
  it("output holds exactly the lines that were printed, in order", async () => {
    let n = 0;
    const res = await runSelfHealingLoop("alpha", "update_prompt_text", original, firstAttempt, tscErr(1), root, { classifyRepair: classifyStub(repair(10, 11), repair(11, 12), repair(12, 13)), verify: () => fail(tscErr(2 + n++)) });
    expect(res.output).toEqual(printed);
  });

  it("emit receives each line instead of the console", async () => {
    const got: string[] = [];
    const res = await runSelfHealingLoop("alpha", "update_prompt_text", original, firstAttempt, tscErr(1), root, { classifyRepair: classifyStub(repair(10, 11)), verify: passed, emit: (l) => got.push(l) });
    expect(printed).toEqual([]);
    expect(got).toEqual(["\n🩹 Self-healing attempt 1/3...", "   Reasoning: 10 to 11", "   ✅ attempt 1 passes verification."]);
    expect(res.output).toEqual(got);
  });
});
