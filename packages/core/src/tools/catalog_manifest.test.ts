// Round 6: `lockedAsOf` in catalog_manifest.json is the resolve cutoff the generator hands to `uv --exclude-newer` / `npm --before`, so
// regenerating an entry reproduces its committed lock instead of picking up upstream releases made since (measured on 2026-11-30: a fresh
// resolve moved pyright, semgrep, pip-audit, jest, eslint and mocha). The dates are checked for shape here; that each one really
// reproduces its lock needs the network and is done by `node scripts/generate-tool-catalog.mjs --only <id>` followed by a diff of catalog_data.ts.
import { describe, it } from "node:test";
import { expect } from "expect";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { shippedCatalog } from "./catalog.js";

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(join(here, "catalog_manifest.json"), "utf-8")) as Array<{ id: string; method: string; lockedAsOf?: string; releasedAt?: string }>;

describe("catalog_manifest lockedAsOf", () => {
  it("is a UTC timestamp in the form the generator accepts, and not in the future", () => {
    for (const m of manifest) {
      if (m.lockedAsOf === undefined) continue;
      expect(m.lockedAsOf).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      expect(Date.parse(m.lockedAsOf)).toBeLessThanOrEqual(Date.now());
    }
  });
  it("is on pip and npm entries only (a release-binary entry resolves nothing)", () => {
    for (const m of manifest) if (m.lockedAsOf !== undefined) expect(["pip-venv", "npm-ci"]).toContain(m.method);
  });
  it("is not earlier than the release of the tool version it locks", () => {
    const released = new Map(shippedCatalog().map((e) => [e.id, Date.parse(e.releasedAt)]));
    for (const m of manifest) if (m.lockedAsOf !== undefined) expect(Date.parse(m.lockedAsOf)).toBeGreaterThanOrEqual(released.get(m.id)!);
  });
  it("names every pip and npm entry except those a date could not be checked for (vitest: npm 10.9.9 crashes on it)", () => {
    const without = manifest.filter((m) => (m.method === "pip-venv" || m.method === "npm-ci") && m.lockedAsOf === undefined).map((m) => m.id);
    expect(without).toEqual(["vitest"]);
  });
});
