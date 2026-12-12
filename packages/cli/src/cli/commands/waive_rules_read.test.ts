// R9-X2 task 3: the list of rules `purix waive add` accepts without a warning is written by hand (unreadRuleWarning). It once left out
// `coverage`, which the coverage policy reads. This fails when a core file starts reading waivers and nobody says which rule it reads,
// and when a rule a reader names in its source is one the warning would call unread.
import { describe, it } from "node:test";
import { expect } from "expect";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { unreadRuleWarning } from "./waive.js";

const CORE_SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "core", "src");

/** Every production core file that reads waivers, and the rules it reads. `display` files only list waivers and decide nothing. */
const READERS: Record<string, string[] | "display"> = {
  "doctor/protection_facts.ts": "display",
  "entrypoints/change_set_decision.ts": ["trust:no-coverage", "security:dependency-check"],
  "gates/security_gate.ts": ["security:scan-limit"],
  "gates/security_waivers.ts": ["security:scan-limit"],
  "gates/trust_waivers.ts": ["trust:no-coverage"],
  "gates/waiver_wiring.ts": ["trust:no-coverage", "security:dependency-check"],
  "verify/licence_check.ts": ["licence"],
  "verify/post_test_checks.ts": ["coverage"],
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".ts") && !p.endsWith(".test.ts")) out.push(p);
  }
  return out;
}

const readers = walk(CORE_SRC)
  .filter((f) => !f.endsWith(join("gates", "waivers.ts")))
  .filter((f) => /from\s+"[^"]*\/waivers(?:\.js)?"|from\s+"\.\/waivers(?:\.js)?"/.test(readFileSync(f, "utf8")))
  .map((f) => relative(CORE_SRC, f).split("\\").join("/"));

describe("the rules `waive add` treats as read", () => {
  it("every core file that reads waivers is named here, so a new reader has to say which rule it reads", () => {
    expect(readers.sort()).toEqual(Object.keys(READERS).sort());
  });
  it("every rule a reader reads is one the warning stays silent for", () => {
    for (const [file, rules] of Object.entries(READERS)) {
      if (rules === "display") continue;
      for (const r of rules) expect({ file, rule: r, warning: unreadRuleWarning(r) }).toEqual({ file, rule: r, warning: undefined });
    }
  });
  it("a plain rule named in a reader's source (rule: \"x\") is one the warning stays silent for", () => {
    for (const rel of readers) {
      const src = readFileSync(join(CORE_SRC, rel), "utf8");
      for (const m of src.matchAll(/\brule:\s*"([a-z_:-]+)"/g)) expect({ file: rel, rule: m[1], warning: unreadRuleWarning(m[1]!) }).toEqual({ file: rel, rule: m[1], warning: undefined });
    }
  });
});
