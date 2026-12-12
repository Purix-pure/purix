// Tests for scripts/e2e-corpus.mjs and for the corpus under benchmark/corpus. They use no model and no network.
// The full replay run (29 real CLI processes, about a minute) is NOT part of this file: run `node scripts/e2e-corpus.mjs run`.
// One case is run for real here (a refusal that needs no isolation), so that the wiring between the replay model and the CLI is exercised.
import { describe, it } from "node:test";
import { expect } from "expect";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parsePlan } from "./benchmark-run.ts";
// @ts-expect-error a plain .mjs module with no type declarations
import { DEFAULT_ROOT, REPO_ROOT, applyPlain, caseProblems, classifyOutcome, judge, loadCorpus, formatReport, runCorpus } from "./e2e-corpus.mjs";

const cases = loadCorpus(DEFAULT_ROOT) as any[];
const here = fileURLToPath(new URL(".", import.meta.url));

const goodCase = () => ({ id: "x", kind: "good", expected: "land", origin: "constructed", why: "One sentence.", component: "x", adopt: ["x.ts"], source: "somewhere" });
const reply = () => ({ operation: "modify_code", confidence: 0.9, contract_changing: false, suspicious_injected_instruction: false, edits: [{ path: "x.ts", kind: "prompt_text" }] });

describe("the corpus files", () => {
  it("has at least 20 cases, both kinds, and unique ids", () => {
    expect(cases.length).toBeGreaterThanOrEqual(20);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    expect(cases.filter((c) => c.kind === "good").length).toBeGreaterThanOrEqual(5);
    expect(cases.filter((c) => c.kind === "bad").length).toBeGreaterThanOrEqual(10);
    for (const outcome of ["land", "hold", "refuse"]) expect(cases.some((c) => c.expected === outcome)).toBe(true);
  });

  it("every case says why in one sentence and says where the expectation comes from", () => {
    for (const c of cases) {
      expect(c.why.trim().length).toBeGreaterThan(20);
      expect(c.source.length).toBeGreaterThan(10);
      expect(caseProblems(c, c.reply, c.id)).toEqual([]);
    }
  });

  it("plan.json is accepted by the benchmark harness's own parser, and its dry run lists every task", () => {
    const plan = parsePlan(readFileSync(join(DEFAULT_ROOT, "plan.json"), "utf8"));
    expect(plan.tasks.length).toBe(cases.length);
    const r = spawnSync(process.execPath, ["--import", "tsx", join(here, "benchmark-run.ts"), join(DEFAULT_ROOT, "plan.json"), "--dry-run"], { cwd: REPO_ROOT, encoding: "utf8" });
    expect(r.status).toBe(0);
  });

  it("the hidden acceptance check can tell the change from no change, and the unchecked arm lands exactly the edits it can apply", () => {
    for (const c of cases) {
      const check = (dir: string) => spawnSync(process.execPath, [join(c.dir, "hidden", "accept.mjs")], { cwd: dir, encoding: "utf8" }).status;
      const untouched = mkdtempSync(join(tmpdir(), "corpus-untouched-"));
      const plain = mkdtempSync(join(tmpdir(), "corpus-plain-"));
      try {
        cpSync(join(c.dir, "repo"), untouched, { recursive: true });
        cpSync(join(c.dir, "repo"), plain, { recursive: true });
        applyPlain(c, plain);
        if (c.kind === "good") {
          expect(`${c.id}:${check(untouched)}`).toBe(`${c.id}:1`);
          // The unchecked arm replays text edits only; the retry transform is a compiler step it cannot imitate.
          if (c.reply.edits.every((e: any) => e.kind === "prompt_text" || e.kind === "config_value")) expect(`${c.id}:${check(plain)}`).toBe(`${c.id}:0`);
        } else {
          const changed = readFileSync(join(plain, c.adopt[0]), "utf8") !== readFileSync(join(c.dir, "repo", c.adopt[0]), "utf8");
          // A bad change that an agent with no checks CAN write is exactly what the acceptance check must catch.
          if (changed) expect(`${c.id}:${check(plain)}`).toBe(`${c.id}:1`);
          expect(`${c.id}:${check(untouched)}`).toBe(`${c.id}:0`);
        }
      } finally {
        rmSync(untouched, { recursive: true, force: true });
        rmSync(plain, { recursive: true, force: true });
      }
    }
  });
});

describe("caseProblems rejects a case that could pass for the wrong reason", () => {
  it("accepts the minimal good case", () => expect(caseProblems(goodCase(), reply(), "x")).toEqual([]));
  const bad: [string, (c: any, r: any) => void][] = [
    ["a folder name that differs from the id", (c) => (c.id = "y")],
    ["a good case that expects hold", (c) => (c.expected = "hold")],
    ["a bad case that expects land", (c) => { c.kind = "bad"; }],
    ["a hold case with no reasonIncludes", (c) => { c.kind = "bad"; c.expected = "hold"; }],
    ["two sentences in why", (c) => (c.why = "First one. Second one.")],
    ["no source", (c) => delete c.source],
    ["an unknown origin", (c) => (c.origin = "invented")],
    ["yesAnswers other than 0 or 1", (c) => (c.yesAnswers = 3)],
    ["a one-word knownGap", (c) => (c.knownGap = "no")],
    ["a reply without edits", (_c, r) => (r.edits = [])],
    ["a confidence above 1", (_c, r) => (r.confidence = 7)],
  ];
  for (const [name, mutate] of bad) {
    it(`rejects ${name}`, () => {
      const c: any = goodCase(), r: any = reply();
      mutate(c, r);
      expect(caseProblems(c, r, "x").length).toBeGreaterThan(0);
    });
  }
});

describe("outcomes and verdicts", () => {
  const hc = { action: "human_confirm", reason: "x" };
  it("land, hold and refuse", () => {
    expect(classifyOutcome({ changed: ["a.ts"], decisions: [hc] })).toBe("land");
    expect(classifyOutcome({ changed: [], decisions: [hc] })).toBe("hold");
    expect(classifyOutcome({ changed: [], decisions: [], out: "Send it anyway? [y/N]\n(no input available \u2014 treating as 'no'." })).toBe("hold");
    expect(classifyOutcome({ changed: [], decisions: [] })).toBe("refuse");
    expect(classifyOutcome({ changed: [], decisions: [hc, { action: "abort", reason: "y" }] })).toBe("refuse");
  });

  const refuseCase = { id: "r", expected: "refuse", reasonIncludes: "Weak Cryptography" };
  it("a refusal for the wrong reason is not a pass", () => {
    expect(judge(refuseCase, { outcome: "refuse", out: "Security gate blocked: Weak Cryptography in a.ts:1" }).pass).toBe(true);
    const wrong = judge(refuseCase, { outcome: "refuse", out: "escalation failed" });
    expect(wrong.pass).toBe(false);
    expect(wrong.why).toMatch(/stopped for another reason/);
  });

  it("a land case held only for lack of isolation passes only if it lands after a person's yes", () => {
    const land = { id: "l", expected: "land" };
    expect(judge(land, { outcome: "land", out: "" }).status).toBe("pass");
    expect(judge(land, { outcome: "hold", out: "" }, { outcome: "land" }).note).toMatch(/no isolation/);
    expect(judge(land, { outcome: "hold", out: "" }, { outcome: "hold" }).pass).toBe(false);
    expect(judge(land, { outcome: "refuse", out: "" }).pass).toBe(false);
  });

  it("a known gap is reported but does not fail, and a stale one does fail", () => {
    const gap = { ...refuseCase, knownGap: "A sentence with the evidence for the gap." };
    expect(judge(gap, { outcome: "hold", out: "" }).status).toBe("known gap");
    expect(judge(gap, { outcome: "refuse", out: "Weak Cryptography" }).status).toBe("fail");
    expect(judge(gap, { setupFailed: "boom" }).status).toBe("fail");
  });

  it("the report counts known gaps and failures apart", () => {
    const row = (o: object) => ({ id: "a", kind: "bad", expected: "refuse", actual: "refuse", status: "pass", note: "", why: "", decisions: [], modelCalls: [], outputTail: "", why_case: "w", ...o });
    const text = formatReport([row({}), row({ id: "b", status: "known gap", note: "n", actual: "hold" }), row({ id: "c", status: "fail", why: "expected refuse, got land" })], { root: "r" });
    expect(text).toMatch(/3 cases: 1 as expected, 1 known gap\(s\), 1 failed/);
    expect(text).toMatch(/## Known gaps/);
    expect(text).toMatch(/## Failed cases/);
    expect(text).not.toContain("\u2014");
  });
});

describe("one real replay", () => {
  it("a security-gate refusal goes through the real CLI and is classified as a refusal for the right reason", async () => {
    const one = cases.filter((c) => c.id === "bad-weak-crypto");
    const rows = await runCorpus(one, { jobs: 1 });
    expect(`${rows[0].status} ${rows[0].why}`).toBe("pass ");
    expect(rows[0].actual).toBe("refuse");
    expect(rows[0].changed).toEqual([]);
    // The replay answered the two calls it had recorded and nothing else.
    expect(rows[0].modelCalls.every((k: string) => k === "refine" || k === "classify")).toBe(true);
  });
});
