// S3.2: a one-line edit in a 1,000-file project selects only the tests that reach it, directly or through other files. This pins the
// behaviour measured for the handoff (the scan itself costs tens of milliseconds at this size). A skipped or cut selection is never a pass:
// that part is in discovery_cap.test.ts.
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { discoverRelatedTests } from "./test_discovery.js";

describe("test selection in a 1,000-file project", () => {
  it("picks only the tests that import the changed file, directly or through a chain, out of 50", () => {
    const root = mkdtempSync(join(tmpdir(), "selection-"));
    try {
      // 1,000 source files in 50 independent chains of 20: f(c,k) imports f(c,k-1). One test per chain imports the chain's LAST file.
      for (let c = 0; c < 50; c++) {
        mkdirSync(join(root, "src", `c${c}`), { recursive: true });
        for (let k = 0; k < 20; k++) {
          const imp = k > 0 ? `import { v${k - 1} } from "./f${k - 1}.js";\n` : "";
          writeFileSync(join(root, "src", `c${c}`, `f${k}.ts`), `${imp}export const v${k} = ${k};\n`);
        }
        writeFileSync(join(root, "src", `c${c}`, "chain.test.ts"), `import { v19 } from "./f19.js";\nimport test from "node:test";\ntest("chain", () => v19);\n`);
      }
      const d = discoverRelatedTests(["src/c7/f0.ts"], root);
      expect(d.truncated).toBe(false);
      expect(d.tests).toEqual(["src/c7/chain.test.ts"]); // 1 of 50, reached through 19 other files
      expect(d.uncovered).toEqual([]);
    } finally {
      safeRmSync(root, { recursive: true, force: true });
    }
  });
});
