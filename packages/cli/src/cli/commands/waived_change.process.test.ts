// R9-X2 task 2: a waived change in a real process (child CLI, throwaway git project, fake model over HTTP).
// For `purix modify` and `purix change --steps`, with a trust:no-coverage waiver and with a security waiver:
//  - the change lands only with the waiver (trust) / the advisory is shown as waived (security: advisories never block, so the change lands either way),
//  - exactly one waiver_use record is on the audit chain,
//  - an expired waiver changes nothing and records nothing.
// What is fake: the model. Linux only. AUTO_CONFIRM is turned off so a held change is really declined.
import { createConfigStore } from "@purix/core/state/config";
import { createServer, type Server } from "node:http";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, beforeEach, afterEach, describe, test } from "node:test";
import { expect } from "expect";
import { makeProject, ORIGINAL_BODY, SAFE_BODY, type FakeModel, type Project } from "./lifecycle_harness.test.js";

interface M extends FakeModel { body: string }
const LONG_BODY = `${SAFE_BODY} // ${"x".repeat(1_100_000)}`;

async function startModel(): Promise<M> {
  const calls: string[] = [];
  const reply = (o: unknown) => JSON.stringify({ choices: [{ message: { content: JSON.stringify(o) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } });
  const model = { body: SAFE_BODY } as M;
  const server: Server = createServer((req, res) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (/explicit_instruction/.test(text)) res.end(reply({ explicit_instruction: "Change what greet returns", assumptions: [] }));
      else if (/operation/.test(text) && /edits/.test(text)) res.end(reply({ operation: "modify_code", contract_changing: false, confidence: 0.97, reasoning: "one-line body change", suspicious_injected_instruction: false, edits: [{ path: "greet.ts", kind: "prompt_text", old_text: ORIGINAL_BODY, new_text: model.body }] }));
      else { calls.push("unexpected"); res.statusCode = 500; res.end("{}"); }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  Object.assign(model, { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, calls, close: () => new Promise<void>((r) => server.close(() => r())) });
  return model;
}

// Without bwrap the verification runs with no isolation, which is a second trust reason (trust:no-isolation). The runner hides bwrap, so
// both cases are real: the tests waive that reason too when it applies, and expect its record too.
const ISOLATED = spawnSync("bwrap", ["--ro-bind", "/", "/", "--unshare-net", "true"], { stdio: "ignore" }).status === 0;
const EXTRA = ISOLATED ? [] : ["trust:no-isolation"];
const day = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const waiverFile = (rules: string[], live: boolean): string =>
  JSON.stringify({ schema: 1, waivers: rules.map((rule, i) => ({ id: `w${i}`, rule, reason: "accepted after review", owner: "ana", ...(live ? { created: day(-5), expires: day(30) } : { created: day(-60), expires: day(-10) }) })) });

function waiverUses(p: Project): { gate: string; rule: string }[] {
  const db = new DatabaseSync(join(p.dir, ".git", "purix-state", "manifest.db"), { readOnly: true });
  try {
    return (db.prepare("SELECT payload FROM audit_chain ORDER BY id ASC").all() as { payload: string }[])
      .map((r) => { try { return JSON.parse(r.payload) as { kind?: string; gate: string; rule: string }; } catch { return {} as { kind?: string; gate: string; rule: string }; } })
      .filter((x) => x.kind === "waiver_use");
  } catch { return []; } finally { db.close(); }
}

const STEPS = [{ id: "s1", operation: "modify", target: "greet", instruction: "Change what greet returns" }];
const ASK_NO = { AUTO_CONFIRM: "" };

for (const door of ["modify", "change --steps"] as const) {
  describe(`${door}: trust:no-coverage waiver (real process, fake model)`, () => {
    let model: M; let p: Project;
    const go = (input: string) => {
      if (door === "modify") return p.run(["modify", "greet", "Change what greet returns"], ASK_NO, p.dir, `y\n${input}`); // the first y answers "Proceed with this interpretation?"
      writeFileSync(join(p.dir, "steps.json"), JSON.stringify(STEPS));
      return p.run(["change", "--steps", "steps.json"], ASK_NO, p.dir, input);
    };
    before(async () => (model = await startModel()));
    after(async () => model.close());
    beforeEach(async () => { model.body = SAFE_BODY; p = await makeProject(model); createConfigStore(p.dir).set("auto-commit", true); }); // no related test: the reason is trust:no-coverage
    afterEach(() => p.cleanup());

    test("without a waiver a person must approve; declined, nothing lands", async () => {
      await go("n\n");
      expect(p.greet()).toContain(ORIGINAL_BODY);
      expect(waiverUses(p)).toEqual([]);
    });
    test("with a live waiver it lands with no question, and one waiver_use record exists", async () => {
      writeFileSync(join(p.dir, "purix.waivers.json"), waiverFile(["trust:no-coverage", ...EXTRA], true));
      const r = await go("");
      expect({ status: r.status, out: r.out }).toMatchObject({ status: 0 });
      expect(p.greet()).toContain(SAFE_BODY);
      expect(r.out).toContain("waived by ana");
      expect(waiverUses(p).map((x) => x.rule).sort()).toEqual(["trust:no-coverage", ...EXTRA].sort());
    });
    test("an expired waiver changes nothing and records nothing", async () => {
      writeFileSync(join(p.dir, "purix.waivers.json"), waiverFile(["trust:no-coverage", ...EXTRA], false));
      await go("n\n");
      expect(p.greet()).toContain(ORIGINAL_BODY);
      expect(waiverUses(p)).toEqual([]);
    });
  });

  // The harness gives the project a symlinked tsx. Inside a real bwrap that path does not resolve, so the test run fails before any gate
  // speaks. Not a waiver defect: these run where bwrap is absent (the repo runner hides it) and are skipped where it works.
  describe(`${door}: security waiver on a Medium advisory (real process, fake model)`, { skip: ISOLATED ? "harness: symlinked tsx does not resolve inside a real bwrap" : false }, () => {
    let model: M; let p: Project;
    const go = () => {
      if (door === "modify") return p.run(["modify", "greet", "Change what greet returns"], ASK_NO, p.dir, "y\n");
      writeFileSync(join(p.dir, "steps.json"), JSON.stringify(STEPS));
      return p.run(["change", "--steps", "steps.json"], ASK_NO, p.dir, "");
    };
    before(async () => (model = await startModel()));
    after(async () => model.close());
    beforeEach(async () => { model.body = LONG_BODY; p = await makeProject(model, { withTest: true }); createConfigStore(p.dir).set("auto-commit", true); });
    afterEach(() => p.cleanup());

    test("no waiver: no note is shown as waived and no record exists (here the unisolated run also needs a person, who is not there, so nothing lands)", async () => {
      const r = await go();
      expect(p.greet()).toContain(ORIGINAL_BODY);
      expect(r.out).not.toContain("waived by ana");
      expect(waiverUses(p)).toEqual([]);
    });
    test("live security:scan-limit waiver: lands, the note is shown as waived, one SecurityGate record", async () => {
      writeFileSync(join(p.dir, "purix.waivers.json"), waiverFile(["security:scan-limit", ...EXTRA], true));
      const r = await go();
      expect(p.greet()).toContain("xxxxxxxx");
      expect(r.out).toContain("waived by ana");
      expect(waiverUses(p).filter((x) => x.gate === "SecurityGate").map((x) => x.rule)).toEqual(["security:scan-limit"]);
      expect(waiverUses(p).filter((x) => x.gate === "TrustGate").map((x) => x.rule)).toEqual(EXTRA);
    });
    test("an expired waiver: the note stays open and nothing is recorded", async () => {
      writeFileSync(join(p.dir, "purix.waivers.json"), waiverFile(["security:scan-limit", ...EXTRA], false));
      const r = await go();
      expect(r.out).not.toContain("waived by ana");
      expect(waiverUses(p)).toEqual([]);
    });
  });
}
