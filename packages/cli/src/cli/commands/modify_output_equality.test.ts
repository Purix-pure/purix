// packages/cli/src/cli/commands/modify_output_equality.test.ts
//
// S1.1 guard (round 2, session A): `purix modify` prints the same words and ends the same way before and after its pipeline moves
// into one core function. The golden file was RECORDED FROM THE CODE BEFORE THE MOVE (UPDATE_GOLDEN=1) and is only re-recorded
// on purpose. Runs the real CLI with a fake model and the real tsc (see lifecycle_harness.test.ts). Linux only; not run on Windows.
import { describe, it, before, after } from "node:test";
import { expect } from "expect";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MD5_BODY, SAFE_BODY, ORIGINAL_BODY, makeProject, startFakeModel, type FakeModel, type Project } from "./lifecycle_harness.test.js";

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), "golden", "modify_output.json");
const MODIFY = ["modify", "greet", "make greet return a hash of the name"];

/** Take out what legitimately differs between runs: paths, timings, ids, timestamps. Words stay. */
function normalize(out: string, p: Project): string {
  const root = p.dir.replace(/\/proj$/, "");
  return out
    .split(root).join("<TMP>")
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, "<TS>")
    .replace(/\b\d+(\.\d+)?\s?(ms|s)\b/g, "<DUR>")
    .replace(/\b[0-9a-f]{8,64}\b/g, "<HEX>")
    .replace(/\r/g, "")
    // The first-run approver line names the OS user and, on Windows, uses a backslash. The golden was recorded on Linux as root, so
    // pin that one line to what Linux prints; every other word still has to match.
    .replace(/\.purix[\\/]authorized_operators\.json — "[^"]*"/g, '.purix/authorized_operators.json — "root"');
}

const recorded: Record<string, { status: number; out: string; file: string }> = {};
const golden: typeof recorded = existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, "utf8")) : {};
const UPDATE = process.env.UPDATE_GOLDEN === "1";

async function scenario(name: string, model: FakeModel, opts: { withTest?: boolean }, args: string[], setup?: (p: Project) => void) {
  const p = await makeProject(model, opts);
  try {
    setup?.(p);
    const r = await p.run(args);
    const got = { status: r.status ?? 0, out: normalize(r.out, p), file: p.greet().includes(ORIGINAL_BODY) ? "original" : p.greet().includes(SAFE_BODY) ? "safe" : p.greet().includes(MD5_BODY) ? "md5" : "other" };
    recorded[name] = got;
    if (!UPDATE) expect(got).toEqual(golden[name]);
  } finally {
    p.cleanup();
  }
}

describe("modify output equality (CLI)", () => {
  let safe: FakeModel, weak: FakeModel, low: FakeModel;
  before(async () => {
    safe = await startFakeModel(SAFE_BODY);
    weak = await startFakeModel(MD5_BODY);
    low = await startFakeModel(SAFE_BODY, ORIGINAL_BODY, 0.2);
  });
  after(async () => {
    await Promise.all([safe.close(), weak.close(), low.close()]);
    if (UPDATE) {
      mkdirSync(dirname(GOLDEN), { recursive: true });
      writeFileSync(GOLDEN, JSON.stringify(recorded, null, 2) + "\n");
    }
  });

  it("clean change, no related test (asks a person; AUTO_CONFIRM answers)", () => scenario("clean_no_test", safe, {}, MODIFY));
  it("clean change with a related test (auto-commit path)", () => scenario("clean_with_test", safe, { withTest: true }, MODIFY));
  it("--dry-run", () => scenario("dry_run", safe, {}, [...MODIFY, "--dry-run"]));
  it("security gate blocks", () => scenario("security_blocked", weak, {}, MODIFY));
  it("TrustGate abort on low confidence", () => scenario("trust_abort", low, { withTest: true }, MODIFY));
  it("unknown component", () => scenario("unknown_component", safe, {}, ["modify", "nope", "x"]));
});
