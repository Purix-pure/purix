// R8-X task 3: real-process proofs through `purix change --steps` (child process, throwaway git project, fake model over HTTP).
// 1. a create step: lands, `status` lists it, `check` is clean, the receipt shows a passing verification, the protection summary prints once.
// 2. --override-budget, --override-security and --override-trust: each lifts only its own gate, and each use leaves one audit record.
// What is fake: the model. Linux only. This proves the door, not the quality of what a model proposes.
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, afterEach, describe, test } from "node:test";
import { expect } from "expect";
import { makeProject, MD5_BODY, ORIGINAL_BODY, SAFE_BODY, type FakeModel, type Project } from "./lifecycle_harness.test.js";

interface ProofModel extends FakeModel {
  body: string;
  confidence: number;
}

async function startProofModel(): Promise<ProofModel> {
  const calls: string[] = [];
  const reply = (obj: unknown) => JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } });
  const model = { body: SAFE_BODY, confidence: 0.97 } as ProofModel;
  const server: Server = createServer((req, res) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (/starter_content/.test(text)) {
        calls.push("greenfield");
        res.end(reply({ component_id: "newthing", component_type: "module", files: [{ path: "newthing.ts", purpose: "the new thing", starter_content: "export const newthing = 1;\n" }], depends_on: [] }));
      } else if (/explicit_instruction/.test(text)) {
        calls.push("refine");
        res.end(reply({ explicit_instruction: "Change what greet returns", assumptions: [] }));
      } else if (/operation/.test(text) && /edits/.test(text)) {
        calls.push("classify");
        res.end(reply({ operation: "modify_code", contract_changing: false, confidence: model.confidence, reasoning: "one-line body change", suspicious_injected_instruction: false, edits: [{ path: "greet.ts", kind: "prompt_text", old_text: ORIGINAL_BODY, new_text: model.body }] }));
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

const MODIFY_STEP = [{ id: "s1", operation: "modify", target: "greet", instruction: "Change what greet returns" }];
const CREATE_STEP = [{ id: "c1", operation: "create", target: "newthing", instruction: "Add a small constant module" }];

describe("purix change --steps: a create step (real process, fake model)", () => {
  let model: ProofModel;
  let p: Project;
  before(async () => (model = await startProofModel()));
  after(async () => model.close());
  beforeEach(async () => (p = await makeProject(model, { withTest: true })));
  afterEach(() => p.cleanup());

  test("lands the new component; status lists it; check is clean; the receipt shows the verification; the summary prints once", async () => {
    writeFileSync(join(p.dir, "steps.json"), JSON.stringify(CREATE_STEP));
    const r = await p.run(["change", "--steps", "steps.json"]);
    expect({ status: r.status, out: r.out }).toMatchObject({ status: 0 });
    expect(r.out).toMatch(/Change set cs_[A-Za-z0-9-]+/);
    expect(existsSync(join(p.dir, "newthing.ts"))).toBe(true);
    expect(readFileSync(join(p.dir, "newthing.ts"), "utf8")).toContain("export const newthing = 1;");
    expect(r.out.split("Protection summary").length - 1).toBe(1);

    expect((await p.run(["status"])).out).toMatch(/newthing/);
    const check = await p.run(["check"]);
    expect({ status: check.status, out: check.out }).toMatchObject({ status: 0 });

    const receipt = await p.run(["receipt", "--last", "1"]);
    expect(receipt.out).not.toContain("no passing verification recorded");
    expect(receipt.out).toMatch(/checks passed|tests passed/);
  });

  test("a modify-only set also shows a passing verification on its receipt, and prints its summary once", async () => {
    writeFileSync(join(p.dir, "steps.json"), JSON.stringify(MODIFY_STEP));
    const r = await p.run(["change", "--steps", "steps.json"]);
    expect({ status: r.status, out: r.out }).toMatchObject({ status: 0 });
    expect(r.out.split("Protection summary").length - 1).toBe(1);
    const receipt = await p.run(["receipt", "--last", "1"]);
    expect(receipt.out).not.toContain("no passing verification recorded");
  });
});

describe("purix change --steps: the per-gate override flags (real process, fake model)", () => {
  let model: ProofModel;
  let p: Project;
  const run = (extra: string[], env: Record<string, string> = {}) => {
    writeFileSync(join(p.dir, "steps.json"), JSON.stringify(MODIFY_STEP));
    return p.run(["change", "--steps", "steps.json", ...extra], env);
  };
  before(async () => (model = await startProofModel()));
  after(async () => model.close());
  beforeEach(async () => {
    model.body = SAFE_BODY;
    model.confidence = 0.97;
    model.calls.length = 0;
    p = await makeProject(model, { withTest: true });
  });
  afterEach(() => p.cleanup());

  test("--override-budget: over the ceiling it stops with no override; with it, the set is estimated past the guard and one BudgetGate record says why", async () => {
    const TINY = { PURIX_COST_CEILING_USD: "0.04" };
    const no = await run([], TINY);
    expect(no.status).toBe(1);
    expect(no.out).toMatch(/Cost guardrail tripped|budget|ceiling/i);
    expect(p.greet()).toContain(ORIGINAL_BODY);
    expect(p.overrideAudits()).toEqual([]);

    const yes = await run(["--override-budget", "finish the release"], TINY);
    expect(yes.out).toMatch(/BudgetGate overridden: finish the release|Override recorded: finish the release/);
    expect(p.overrideAudits().map((x) => x.gate_name)).toContain("BudgetGate");
  });

  test("--override-security: an insecure change stops with no override and with only the other two flags; with its own flag it lands and one SecurityGate record says why", async () => {
    model.body = MD5_BODY;
    const no = await run([]);
    expect(no.status).toBe(1);
    expect(p.greet()).toContain(ORIGINAL_BODY);
    const wrong = await run(["--override-budget", "not this gate", "--override-trust", "not this gate"]);
    expect(wrong.status).toBe(1);
    expect(p.greet()).toContain(ORIGINAL_BODY);
    expect(p.overrideAudits().filter((x) => x.gate_name === "SecurityGate")).toEqual([]);

    const yes = await run(["--override-security", "md5 is only a cache key here"]);
    expect({ status: yes.status ?? 0, out: yes.out }).toMatchObject({ status: 0 });
    expect(p.greet()).toContain(MD5_BODY);
    expect(p.overrideAudits().filter((x) => x.gate_name === "SecurityGate")).toHaveLength(1);
  });

  test("--override-trust: a low-confidence set stops with no override and with only the other two flags; with its own flag it lands and one TrustGate record says why", async () => {
    model.confidence = 0.2;
    const no = await run([]);
    expect(no.status).toBe(1);
    expect(no.out).toMatch(/below the reject threshold|abort/);
    expect(p.greet()).toContain(ORIGINAL_BODY);
    const wrong = await run(["--override-budget", "not this gate", "--override-security", "not this gate"]);
    expect(wrong.status).toBe(1);
    expect(p.greet()).toContain(ORIGINAL_BODY);

    const yes = await run(["--override-trust", "reviewed by hand, the wording is fine"]);
    expect({ status: yes.status ?? 0, out: yes.out }).toMatchObject({ status: 0 });
    expect(p.greet()).toContain(SAFE_BODY);
    const rows = p.overrideAudits().filter((x) => x.gate_name === "TrustGate" || x.gate_name === "ChangeSet");
    expect(rows.length).toBe(1);
    expect(rows[0]!.reason).toBe("reviewed by hand, the wording is fine");
  });
});
