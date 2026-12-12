// packages/core/src/cli-io/exit_codes_doc.test.ts
//
// WP-3.2: docs/EXIT_CODES.md is the one list of exit codes. It must say exactly what EXIT and EXIT_WORDS say: the same codes, the same
// names, the same words, and each quoted line of code must really be in exit_codes.ts. A code added, dropped or renamed on one side only fails here.
import { describe, test } from "node:test";
import { expect } from "expect";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EXIT, EXIT_WORDS } from "./exit_codes";

const repoRoot = join(import.meta.dirname, "..", "..", "..", "..");
const doc = readFileSync(join(repoRoot, "docs", "EXIT_CODES.md"), "utf8");
const source = readFileSync(join(import.meta.dirname, "exit_codes.ts"), "utf8");

type Row = { code: number; name: string; word: string; quoted: string };

/** The table rows: `| 0 | `OK` | `ok` | when | `line` |` (the line may sit in a double-backtick span when it holds a backtick). */
function tableRows(): Row[] {
  const rows: Row[] = [];
  for (const line of doc.split(/\r?\n/)) {
    const m = /^\| (\d+) \| `(\w+)` \| `(\w+)` \|.*\| (``? ?)(.+?)( ?``?) \|$/.exec(line);
    if (m) rows.push({ code: Number(m[1]), name: m[2]!, word: m[3]!, quoted: m[5]! });
  }
  return rows;
}

describe("docs/EXIT_CODES.md matches EXIT and EXIT_WORDS", () => {
  const rows = tableRows();

  test("the doc lists exactly the codes in EXIT, with the same names", () => {
    const fromCode = Object.entries(EXIT).map(([name, code]) => `${code} ${name}`).sort();
    const fromDoc = rows.map((r) => `${r.code} ${r.name}`).sort();
    expect(fromDoc).toEqual(fromCode);
  });

  test("the doc lists exactly the words in EXIT_WORDS", () => {
    const fromCode = Object.entries(EXIT_WORDS).map(([code, word]) => `${code} ${word}`).sort();
    const fromDoc = rows.map((r) => `${r.code} ${r.word}`).sort();
    expect(fromDoc).toEqual(fromCode);
  });

  test("every quoted line of code is in exit_codes.ts, on the line of its own code", () => {
    for (const r of rows) {
      expect(source.includes(r.quoted)).toBe(true);
      expect(r.quoted).toContain(`${r.name}: ${r.code},`);
    }
  });

  test("the doc says code 1 cannot be told from an ordinary failure by the code alone, and that --json tells them apart", () => {
    expect(doc).toMatch(/cannot tell the two apart by the code alone/);
    expect(doc).toMatch(/With `--json` the document tells them apart/);
  });

  test("EXIT_WORDS has a word for every code in EXIT", () => {
    for (const code of Object.values(EXIT)) expect(typeof EXIT_WORDS[code]).toBe("string");
  });
});
