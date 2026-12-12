// R10-Z task 2: a coverage `block` lifted through the real CLI with `--override-coverage` (child process, throwaway git project, fake model over HTTP).
// The project's one test imports greet.ts and calls greet, and node:test's lcov report (the producer in verify/tests.ts) is read for changed-line coverage.
// The fake model's change adds a function nothing calls, so the changed lines are not run and PURIX_COVERAGE_POLICY=block stops it.
// What is checked, for `change --steps` and for `modify`: stopped without the flag (nothing lands, no override record); lands with the flag and a reason, with
// one audit record for the coverage gate, and the output says the policy would have stopped it; an empty reason is refused before anything runs; another
// gate's flag (--override-trust) does not lift a coverage block. Linux only. What is fake: the model. Where the real run reports no changed-line coverage the
// tests that need it say so and stop (see `measured`).
import { createServer, type Server } from "node:http";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, afterEach, describe, test } from "node:test";
import { expect } from "expect";
import { makeProject, ORIGINAL_BODY, type FakeModel, type Project } from "./lifecycle_harness.test.js";

const ADDED = 'return "hello " + name;\n}\nexport function farewell(name: string): string {\n  return "bye " + name;';
const TEST_FILE = 'import { test } from "node:test";\nimport { greet } from "./greet.ts";\ntest("greet is covered", () => { if (!greet("a")) throw new Error("empty"); });\n';

async function startModel(): Promise<FakeModel> {
  const calls: string[] = [];
  const reply = (o: unknown) => JSON.stringify({ choices: [{ message: { content: JSON.stringify(o) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } });
  const server: Server = createServer((req, res) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (/explicit_instruction/.test(text)) res.end(reply({ explicit_instruction: "Add a farewell function", assumptions: [] }));
      else if (/operation/.test(text) && /edits/.test(text)) res.end(reply({ operation: "modify_code", contract_changing: false, confidence: 0.97, reasoning: "adds one function", suspicious_injected_instruction: false, edits: [{ path: "greet.ts", kind: "prompt_text", old_text: ORIGINAL_BODY, new_text: ADDED }] }));
      else { calls.push("unexpected"); res.statusCode = 500; res.end("{}"); }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, calls, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const STEPS = [{ id: "s1", operation: "modify", target: "greet", instruction: "Add a farewell function" }];
const BLOCK = { PURIX_COVERAGE_POLICY: "block" };

for (const door of ["modify", "change --steps"] as const) {
  describe(`${door}: --override-coverage lifts a coverage block (real process, fake model)`, () => {
    let model: FakeModel; let p: Project;
    const go = (extra: string[] = [], env: Record<string, string> = {}) => {
      const base = door === "modify" ? ["modify", "greet", "Add a farewell function"] : ["change", "--steps", "steps.json"];
      if (door !== "modify") writeFileSync(join(p.dir, "steps.json"), JSON.stringify(STEPS));
      return p.run([...base, ...extra], { ...BLOCK, ...env }, p.dir, door === "modify" ? "y\n" : undefined);
    };
    const landed = () => p.greet().includes("farewell");
    const coverageAudits = () => p.overrideAudits().filter((a) => /coverage/i.test(a.gate_name));
    before(async () => (model = await startModel()));
    after(async () => model.close());
    beforeEach(async () => { p = await makeProject(model, { withTest: true }); writeFileSync(join(p.dir, "greet.test.js"), TEST_FILE); });
    afterEach(() => p.cleanup());

    test("without the flag the block stops the change and no override is recorded", async () => {
      const r = await go();
      const measured = /coverage policy/i.test(r.out);
      if (!measured) {
        // Merge R10-T: this used to return and pass. A policy that never blocks then passed all four tests (checked by mutation). It now fails,
        // unless the machine is known not to measure changed-line coverage and says so with PURIX_TEST_NO_COVERAGE=1.
        if (process.env["PURIX_TEST_NO_COVERAGE"] === "1") { console.log(`NOTE (${door}): no changed-line coverage on this machine, so nothing to block:\n${r.out.slice(-600)}`); return; }
        throw new Error(`(${door}) the real run reported no changed-line coverage, so the block was never exercised. Output tail:\n${r.out.slice(-600)}`);
      }
      expect(landed()).toBe(false);
      expect(r.out).toMatch(/Stopped by the coverage policy/);
      expect(coverageAudits()).toEqual([]);
    });
    test("with the flag and a reason the change lands, the output says the policy would have stopped it, and one coverage record exists", async () => {
      const blocked = /coverage policy/i.test((await go()).out);
      if (!blocked) return; // no changed-line coverage in this environment: see the first test's note
      const r = await go(["--override-coverage", "accepted for this spike"]);
      expect({ status: r.status, landed: landed() }).toEqual({ status: 0, landed: true });
      expect(r.out).toMatch(/would have stopped|accepted for this spike/i);
      const rows = coverageAudits();
      expect(rows.length).toBe(1);
      expect(rows[0]!.reason).toContain("accepted for this spike");
    });
    test("an empty reason is refused and nothing runs", async () => {
      const r = await go(["--override-coverage", " "]);
      expect(r.out).toMatch(/needs a reason in words/);
      expect(landed()).toBe(false);
      expect(model.calls).not.toContain("classify");
    });
    test("another gate's flag does not lift a coverage block", async () => {
      const first = await go();
      if (!/coverage policy/i.test(first.out)) return;
      await go(["--override-trust", "wrong gate"]);
      expect(landed()).toBe(false);
      expect(coverageAudits()).toEqual([]);
    });
  });
}
