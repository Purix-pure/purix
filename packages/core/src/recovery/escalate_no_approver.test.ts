// packages/core/src/recovery/escalate_no_approver.test.ts
//
// Pins the escalate.ts change of round 3 (sessions 2 and 3): the optional step "promote the fix into the local operation library"
// asked assertAuthorizedToApprove() first, and with no approver on record that threw, which threw away a fix that had already passed
// verification. Now the step is skipped, says why, and records it. Real runEscalation, real events table, real approver check;
// only the HTTP call and the sandbox verifier are stubbed. Linux only; simulated payloads; not a real model.
// The fixture block (project, fetch stub) is the same one escalate_output.test.ts and its neighbours each carry; it is repeated here
// because those files do not export it. A shared escalate harness would remove all copies at once (see the handoff).
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { closeDb, writeManifest } from "../manifest/store.js";
import { persistProviderChoice } from "../llm/providers.js";
import { listEvents } from "../manifest/events.js";
import { clearNoInputForTests, lockPrompts, setNoInput, unlockPromptsForTests } from "../cli-io/confirm.js";
import { safeRmSync } from "../platform/fs_retry.js";
import { runEscalation } from "./escalate.js";
import type { ManifestEntry } from "../manifest/schema.js";
import type { SandboxVerificationResult } from "../sandbox/sandbox.js";

const pass = (): SandboxVerificationResult => ({ status: "pass", isolation: "bubblewrap", testCounts: { passed: 1, failed: 0, skipped: 0 } } as unknown as SandboxVerificationResult);

function entry(id: string, files: string[]): ManifestEntry {
  return {
    component_id: id, component_type: "module", current_version: 1, schema_version: 5,
    parts: { tools: [], config: {} }, files, depends_on: [], depended_on_by: [], version_history: [],
    verification_status: "pass", last_synced_hash: "h",
  } as unknown as ManifestEntry;
}

const FIX = {
  edits: [{ path: "src/a.ts", kind: "prompt_text", old_text: "a = 1", new_text: "a = 2" }],
  reasoning: "set a to 2", is_new_capability: false, suspicious_injected_instruction: false,
};
const original = [{ path: "src/a.ts", content: "export const a = 1;\nexport const b = 2;\n" }];

let root: string;
let prevCwd: string;
let realFetch: typeof fetch;
let log: typeof console.log;
let savedKey: string | undefined;
let savedAuto: string | undefined;
let printed: string[];

beforeEach(() => {
  prevCwd = process.cwd();
  root = realpathSync(mkdtempSync(join(tmpdir(), "purix-esc-noappr-")));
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
  savedAuto = process.env.AUTO_CONFIRM;
  delete process.env.AUTO_CONFIRM;
  setNoInput(); // a shell that cannot ask (an agent's tool call, CI): no approver can be registered by a "yes", and nothing waits on stdin
  process.env.OPENAI_API_KEY = "sk-test";
  persistProviderChoice("openai");
  unlockPromptsForTests();
  writeManifest(entry("alpha", ["src/a.ts"]));
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(FIX) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { status: 200 });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.log = log;
  if (savedKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = savedKey;
  if (savedAuto === undefined) delete process.env.AUTO_CONFIRM; else process.env.AUTO_CONFIRM = savedAuto;
  unlockPromptsForTests();
  clearNoInputForTests();
  closeDb();
  process.chdir(prevCwd);
  safeRmSync(root);
});

const promotionEvents = () => listEvents({ kind: "confirm_response" }).map((e) => e.detail as { checkpoint_kind?: string; approved?: boolean; reason?: string }).filter((d) => d.checkpoint_kind === "library_promotion");

describe("runEscalation: a fix that passed verification survives a missing approver", () => {
  it("no approver on record, a shell that cannot ask: the fix is returned, 'Not promoted:' is said, the reason is recorded", async () => {
    const res = await runEscalation("alpha", "update_prompt_text", "set a to 2", original, "src/a.ts(1,14): error TS2322", root, { verify: () => pass() });
    expect(res.ok).toBe(true);
    expect(res.files?.find((f) => f.path === "src/a.ts")?.new_content).toContain("a = 2");
    const line = (res.output ?? []).find((l) => l.includes("Not promoted:"));
    expect(line).toBeDefined();
    expect(line).toContain("No approver is registered");
    expect(printed.join("\n")).toContain("Not promoted:");
    expect(promotionEvents()).toEqual([{ checkpoint_kind: "library_promotion", approved: false, reason: "no_authorized_approver" }]);
  });

  it("nobody to ask at all (the MCP server): the step is skipped for a different, separately recorded reason", async () => {
    lockPrompts("test: protocol host");
    const res = await runEscalation("alpha", "update_prompt_text", "set a to 2", original, "src/a.ts(1,14): error TS2322", root, { verify: () => pass() });
    expect(res.ok).toBe(true);
    expect((res.output ?? []).some((l) => l.includes("Not promoted:"))).toBe(false);
    expect(promotionEvents()).toEqual([{ checkpoint_kind: "library_promotion", approved: false, reason: "no_prompt_channel" }]);
  });
});
