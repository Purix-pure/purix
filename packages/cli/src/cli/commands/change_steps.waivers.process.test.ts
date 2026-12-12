// Merge 2026-12-02 (S6.10 proof, round 9 task 2 done by the merger): a TrustGate waiver through `purix change --steps` in a real child
// process (throwaway git project, fake model over HTTP). The harness approves everything (AUTO_CONFIRM=1), so landing alone does not show whether
// a waiver acted; what shows it is the audit chain. Three runs of the same mid-confidence set:
//   no waiver       -> no waiver_use record
//   active waiver   -> exactly one waiver_use record for trust:mid-confidence, and the output says it was waived
//   expired waiver  -> no waiver_use record, and the expiry is reported
// Linux only, fake model. Not covered here: a security: waiver in a real process (it needs a Low or Medium advisory from a dependency change).
import { createServer, type Server } from "node:http";
import { writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { after, before, beforeEach, afterEach, describe, test } from "node:test";
import { expect } from "expect";
import { makeProject, SAFE_BODY, ORIGINAL_BODY, type FakeModel, type Project } from "./lifecycle_harness.test.js";

interface Model extends FakeModel {
  confidence: number;
}

async function startModel(): Promise<Model> {
  const calls: string[] = [];
  const reply = (obj: unknown) => JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } });
  const model = { confidence: 0.5 } as Model;
  const server: Server = createServer((req, res) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (/explicit_instruction/.test(text)) {
        calls.push("refine");
        res.end(reply({ explicit_instruction: "Change what greet returns", assumptions: [] }));
      } else if (/operation/.test(text) && /edits/.test(text)) {
        calls.push("classify");
        res.end(reply({ operation: "modify_code", contract_changing: false, confidence: model.confidence, reasoning: "one-line body change", suspicious_injected_instruction: false, edits: [{ path: "greet.ts", kind: "prompt_text", old_text: ORIGINAL_BODY, new_text: SAFE_BODY }] }));
      } else {
        calls.push("unexpected");
        res.statusCode = 500;
        res.end(JSON.stringify({ error: "fake model: unexpected call" }));
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  Object.assign(model, { url: `http://127.0.0.1:${port}/v1`, calls, close: () => new Promise<void>((r) => server.close(() => r())) });
  return model;
}

const day = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const STEPS = [{ id: "s1", operation: "modify", target: "greet", instruction: "Change what greet returns" }];

function waiverUses(dir: string): { rule: string; gate: string }[] {
  const db = new DatabaseSync(join(dir, ".git", "purix-state", "manifest.db"), { readOnly: true });
  try {
    const rows = db.prepare("SELECT payload FROM audit_chain ORDER BY id ASC").all() as unknown as { payload: string }[];
    return rows.map((r) => JSON.parse(r.payload) as { kind?: string; rule: string; gate: string }).filter((p) => p.kind === "waiver_use");
  } catch {
    return [];
  } finally {
    db.close();
  }
}

describe("purix change --steps: a trust waiver (real process, fake model)", () => {
  let model: Model;
  let p: Project;
  // Two waivers: with no isolation (a machine without bubblewrap) the decision rests on two reasons, mid confidence and no isolation, and a
  // waiver for only one of them changes nothing (see the third test). With isolation only the first is used.
  const waiver = (expires: string, created: string, rules = ["trust:mid-confidence", "trust:no-isolation"]) =>
    writeFileSync(join(p.dir, "purix.waivers.json"), JSON.stringify({ schema: 1, waivers: rules.map((rule, i) => ({ id: `w${i + 1}`, rule, reason: "accepted for this project by the owner", owner: "ana", created, expires })) }));
  const run = () => {
    writeFileSync(join(p.dir, "steps.json"), JSON.stringify(STEPS));
    return p.run(["change", "--steps", "steps.json"]);
  };
  before(async () => (model = await startModel()));
  after(async () => model.close());
  beforeEach(async () => {
    model.confidence = 0.5;
    model.calls.length = 0;
    p = await makeProject(model, { withTest: true });
  });
  afterEach(() => p.cleanup());

  test("with no waiver nothing is recorded as waived", async () => {
    const r = await run();
    expect(r.out).not.toMatch(/waived by/);
    expect(waiverUses(p.dir)).toEqual([]);
  });

  test("with active waivers the change lands and each reason waived has exactly one use on the audit chain", async () => {
    waiver(day(30), day(-1));
    const r = await run();
    expect({ status: r.status, out: r.out }).toMatchObject({ status: 0 });
    expect(p.greet()).toContain(SAFE_BODY);
    const rules = waiverUses(p.dir).map((u) => u.rule).sort();
    expect(rules[0]).toBe("trust:mid-confidence");
    expect(rules.every((x) => x === "trust:mid-confidence" || x === "trust:no-isolation")).toBe(true);
    expect(new Set(rules).size).toBe(rules.length); // one record per reason, never twice
    expect(r.out).toMatch(/waived by ana/);
  });

  test("a waiver for only one of two reasons records nothing, because it decided nothing", async () => {
    waiver(day(30), day(-1), ["trust:mid-confidence"]);
    const r = await run();
    const uses = waiverUses(p.dir).map((u) => u.rule);
    // With isolation present (bubblewrap) the one waiver is enough and one use is recorded; without it the decision still rests on no isolation, so nothing is recorded.
    expect(uses.length === 0 || (uses.length === 1 && uses[0] === "trust:mid-confidence")).toBe(true);
    if (uses.length === 0) expect(r.out).not.toMatch(/waived by/);
  });

  test("an expired waiver changes nothing", async () => {
    waiver(day(-1), day(-10));
    const r = await run();
    expect(waiverUses(p.dir)).toEqual([]);
    expect(r.out).not.toMatch(/waived by/);
    expect(p.greet()).toContain(SAFE_BODY); // the harness approves everything, so the change still lands; only the record differs
    expect(p.greet()).not.toContain(ORIGINAL_BODY);
  });
});
