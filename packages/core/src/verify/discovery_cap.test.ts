// S3.4 (F3): the 20,000-file cap of test discovery, tested with a REAL tree past the cap. A cut search must never read as "no test
// is related" / "uncovered 0": the flag must reach the wording.
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { discoverRelatedTests } from "./test_discovery.js";
import { changedFilesNotVouchedFor } from "./discovery_cut.js";
import { notTestedMessage } from "./outcome.js";

function build(root: string, n: number): void {
  for (let i = 0; i < n; i++) {
    const d = join(root, "src", `d${Math.floor(i / 100)}`);
    if (i % 100 === 0) mkdirSync(d, { recursive: true });
    writeFileSync(join(d, `f${i}.ts`), `export const v${i} = ${i};\n`);
  }
}

describe("test discovery cap (F3)", () => {
  it("a tree past 20,000 files is reported as cut, and the wording says the search stopped, never that no test is related", () => {
    const root = mkdtempSync(join(tmpdir(), "discovery-cap-"));
    try {
      build(root, 20_100);
      writeFileSync(join(root, "changed.ts"), "export const c = 1;\n");
      const d = discoverRelatedTests(["changed.ts"], root);
      expect(d.truncated).toBe(true);
      expect(d.scanned).toBeLessThanOrEqual(20_001); // the cap, plus the changed file itself
      expect(d.uncovered).toContain("changed.ts");
      // What the sandbox does with the flag: every changed file is "not vouched for" and the sentence names the cut.
      const vouched = changedFilesNotVouchedFor(d, ["changed.ts"]);
      expect(vouched).toEqual(["changed.ts"]);
      const msg = notTestedMessage(vouched, { searchCut: true }) ?? "";
      expect(msg).toContain("stopped at its file limit");
      expect(msg).not.toContain("no test is related");
    } finally {
      safeRmSync(root, { recursive: true, force: true });
    }
  });

  it("a small tree is not cut, and then 'no test is related' is the honest sentence", () => {
    const root = mkdtempSync(join(tmpdir(), "discovery-small-"));
    try {
      build(root, 50);
      writeFileSync(join(root, "changed.ts"), "export const c = 1;\n");
      const d = discoverRelatedTests(["changed.ts"], root);
      expect(d.truncated).toBe(false);
      expect(changedFilesNotVouchedFor(d, ["changed.ts"])).toEqual([]);
      expect(notTestedMessage(["changed.ts"])).toContain("no test is related");
    } finally {
      safeRmSync(root, { recursive: true, force: true });
    }
  });
});
