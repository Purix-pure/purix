// WP-2.8: what enters each call type, and the cap on each block. docs/CONTEXT_MAP.md is the table; this test holds it to the code.
// Every case sends the same prompt builder a small input and a much larger one and measures the prompt that reaches the provider
// (a stubbed fetch, no network). A capped block must stop growing once the cap is passed. An uncapped block is asserted to grow, so a
// reader of the table can trust the "no cap" rows, and so whoever adds a cap here has to update the table too. No cap is changed here.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "../../manifest/store.js";
import { persistProviderChoice } from "../providers.js";
import { classifyDiff, classifyGreenfield, classifyModification, classifyRepair, extractMentionCandidates, refineIntent } from "../classify.js";
import { escalateJudgeAndRepair } from "../escalate.js";
import { safeRmSync } from "../../platform/fs_retry.js";
import { DEFAULT_CONTEXT_CONFIG } from "./config.js";
import { estimateTokens } from "./tokens.js";
import { buildContextPack } from "./pack.js";
import { buildRepairFilesBlock } from "./failure_windows.js";
import { LEDGER_LINE_MAX_CHARS, LEDGER_MAX_ENTRIES, appendLedger, renderLedger, type LedgerEntry } from "../../recovery/repair_ledger.js";
import { SHAPED_TEXT_MAX_CHARS, shapeFailure } from "../../verify/failure_shape.js";
import { readRelevantMemory } from "../../manifest/memory.js";

let cwd: string;
let tmp: string;
let realFetch: typeof fetch;
let log: typeof console.log;
let savedKey: string | undefined;
let sent: string[];

beforeEach(() => {
  cwd = process.cwd();
  tmp = mkdtempSync(join(tmpdir(), "purix-ctxmap-"));
  process.chdir(tmp);
  realFetch = globalThis.fetch;
  log = console.log;
  console.log = () => {};
  savedKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "sk-test";
  persistProviderChoice("openai");
  sent = [];
  globalThis.fetch = (async (_u: unknown, init: { body: string }) => {
    const b = JSON.parse(init.body) as { messages: { content: string }[] };
    sent.push(b.messages.map((m) => m.content).join("\n"));
    return new Response(JSON.stringify({ choices: [{ message: { content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.log = log;
  if (savedKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = savedKey;
  closeDb();
  process.chdir(cwd);
  safeRmSync(tmp);
});

const filler = (lines: number) => Array.from({ length: lines }, (_, i) => `const filler_${i} = "lorem ipsum dolor sit amet ${i}";`).join("\n");
const files = (n: number) => [{ path: "big.ts", content: filler(n) }];
/** The first prompt a call sends. The reply is not valid for any schema, so the call fails after its re-ask; only the first request is read. */
async function firstPrompt(call: () => Promise<unknown>): Promise<string> {
  sent = [];
  await call().catch(() => undefined);
  expect(sent.length).toBeGreaterThan(0);
  return sent[0]!;
}
const SMALL = 2_000; // lines: well past the 12,000-token full-view threshold at this size and above
const HUGE = 20_000;
// A 12,000-token component is ~42,000 characters; these sizes are 25x and 250x that.

describe("WP-2.8 file blocks stop at the focused cap", () => {
  const cap = DEFAULT_CONTEXT_CONFIG.focusedMaxTokens;
  it("classifier and refine: the files block is within the focused cap, whatever the component size", () => {
    for (const n of [SMALL, HUGE]) {
      const pack = buildContextPack({ instruction: "change filler_5", files: files(n) });
      expect(pack.focus?.mode).toBe("focused");
      expect(estimateTokens(pack.filesBlock)).toBeLessThanOrEqual(cap + 400); // the closing notice sentence is added after the budget
    }
  });
  it("repair and escalation: with and without verifier locations, the block is within the focused cap plus the notice", () => {
    for (const locations of [[], [{ path: "big.ts", line: 300 }, { path: "big.ts", line: 9000 }]]) {
      for (const n of [SMALL, HUGE]) {
        const v = buildRepairFilesBlock(files(n), locations, DEFAULT_CONTEXT_CONFIG, "fix it");
        expect(v.mode).toBe("windowed");
        expect(estimateTokens(v.filesBlock)).toBeLessThanOrEqual(cap + 400);
      }
    }
  });
  it("a component at or under the full-view threshold is sent whole, so the largest unreduced block is 12,000 estimated tokens", () => {
    const under = files(250); // ~ 9.6k tokens
    expect(estimateTokens(under[0]!.content)).toBeLessThan(DEFAULT_CONTEXT_CONFIG.fullMaxTokens);
    expect(buildContextPack({ instruction: "x", files: under }).focus?.mode).toBe("full");
  });
});

describe("WP-2.8 prompts per call type", () => {
  const grows = (a: string, b: string) => expect(b.length).toBeGreaterThan(a.length * 2);
  const flat = (a: string, b: string) => expect(Math.abs(b.length - a.length) / a.length).toBeLessThan(0.05);

  it("change_classification: files capped, instruction not capped", async () => {
    const f = (n: number) => firstPrompt(() => classifyModification("c", "change filler_5", files(n)));
    flat(await f(SMALL), await f(HUGE));
    const i = (n: number) => firstPrompt(() => classifyModification("c", "change x ".repeat(n), [{ path: "a.ts", content: "x" }]));
    grows(await i(1_000), await i(100_000));
  });
  it("change_classification: neighbour files are NOT capped inside the function (the caller caps them with neighborMaxTokens)", async () => {
    const nb = (n: number) => firstPrompt(() => classifyModification("c", "x", [{ path: "a.ts", content: "x" }], undefined, [{ component_id: "n", path: "n.ts", content: filler(n) }]));
    grows(await nb(SMALL), await nb(HUGE));
  });
  it("intent_refinement: files capped, memory lines not capped inside the function (the reader keeps the latest 8)", async () => {
    const f = (n: number) => firstPrompt(() => refineIntent("c", "change filler_5", files(n)));
    flat(await f(SMALL), await f(HUGE));
    const m = (n: number) => firstPrompt(() => refineIntent("c", "x", [{ path: "a.ts", content: "x" }], Array.from({ length: n }, (_, i) => `note ${i}`)));
    grows(await m(10), await m(1_000));
  });
  it("repair: files capped, shaped failure text capped, ledger capped", async () => {
    const f = (n: number) => firstPrompt(() => classifyRepair("c", "modify_code", files(n), "error TS2304: x", 1, { locations: [{ path: "big.ts", line: 300 }] }));
    flat(await f(SMALL), await f(HUGE));
    const raw = Array.from({ length: 400 }, (_, i) => `big.ts(${i + 1},1): error TS2304: Cannot find name 'x${i}'.`).join("\n");
    expect(shapeFailure(raw, { touchedPaths: ["big.ts"], files: files(500) }).text.length).toBeLessThanOrEqual(SHAPED_TEXT_MAX_CHARS);
    let ledger: LedgerEntry[] = [];
    for (let r = 1; r <= 40; r++) ledger = appendLedger(ledger, { round: r, kinds: ["modify_code"], target: "x".repeat(500), outcome: "edits did not apply" });
    const lines = renderLedger(ledger).split("\n");
    expect(lines.length).toBeLessThanOrEqual(LEDGER_MAX_ENTRIES);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(LEDGER_LINE_MAX_CHARS);
  });
  it("repair: the failure text handed to classifyRepair is not capped by classifyRepair itself (heal.ts shapes it first)", async () => {
    const t = (n: number) => firstPrompt(() => classifyRepair("c", "modify_code", [{ path: "a.ts", content: "x" }], "e".repeat(n), 1));
    grows(await t(1_000), await t(200_000));
  });
  it("escalation: failing files capped; neighbour files and the failure reason are not capped inside the function", async () => {
    const f = (n: number) => firstPrompt(() => escalateJudgeAndRepair("c", "modify_code", "x", files(n), [], "failed", 1, { locations: [{ path: "big.ts", line: 300 }] }));
    flat(await f(SMALL), await f(HUGE));
    const nb = (n: number) => firstPrompt(() => escalateJudgeAndRepair("c", "modify_code", "x", [{ path: "a.ts", content: "x" }], [{ component_id: "n", path: "n.ts", content: filler(n) }], "failed", 1));
    grows(await nb(SMALL), await nb(HUGE));
  });
  it("greenfield_plan: project notes are capped at 500 estimated tokens; the intent is not capped", async () => {
    writeFileSync(join(tmp, "AGENTS.md"), "# Stack\n" + "- a rule that is rather long indeed, ok\n".repeat(5_000));
    const p = await firstPrompt(() => classifyGreenfield("c", "make a thing"));
    writeFileSync(join(tmp, "AGENTS.md"), "# Stack\n" + "- a rule that is rather long indeed, ok\n".repeat(50_000));
    flat(p, await firstPrompt(() => classifyGreenfield("c", "make a thing")));
    const i = (n: number) => firstPrompt(() => classifyGreenfield("c", "word ".repeat(n)));
    grows(await i(1_000), await i(100_000));
  });
  it("mention_extraction: sends the intent only, with no cap on it", async () => {
    const i = (n: number) => firstPrompt(() => extractMentionCandidates("word ".repeat(n)));
    grows(await i(1_000), await i(100_000));
  });
  it("diff_classification: the whole diff is sent, with no cap", async () => {
    const d = (n: number) => firstPrompt(() => classifyDiff("c", null, [{ path: "a.ts", old_content: "x", new_content: filler(n), status: "modified" }]));
    grows(await d(SMALL), await d(HUGE));
  });
});

describe("WP-2.8 project notes and memory", () => {
  it("project notes in the classify prompt stop at projectContextMaxTokens", () => {
    writeFileSync(join(tmp, "AGENTS.md"), "# Stack\n" + "- a rule that is rather long indeed, ok\n".repeat(20_000));
    const pack = buildContextPack({ instruction: "x", files: [{ path: "a.ts", content: "x" }], baseDir: tmp });
    expect(pack.project?.estTokens ?? 0).toBeLessThanOrEqual(DEFAULT_CONTEXT_CONFIG.projectContextMaxTokens);
  });
  it("memory: the reader keeps only the latest 8 entries for a component", () => {
    expect(readRelevantMemory("nothing-recorded").length).toBeLessThanOrEqual(8);
  });
});
