// S6.3: the committed policy file with three profiles. A profile only ever tightens optional checks; it has no key that reaches the trust-gate floor.
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { PROFILE_SETTINGS, PROJECT_POLICY_FILE, loadProjectPolicy, describeProjectPolicy } from "./project_policy.js";

const withDir = (file: string | null, fn: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "project-policy-"));
  try {
    if (file !== null) writeFileSync(join(dir, PROJECT_POLICY_FILE), file);
    fn(dir);
  } finally {
    safeRmSync(dir, { recursive: true, force: true });
  }
};

describe("loadProjectPolicy", () => {
  it("a missing file is the standard profile and says so", () => {
    withDir(null, (dir) => {
      const p = loadProjectPolicy(dir);
      expect(p.profile).toBe("standard");
      expect(p.source).toBe("default-absent");
      expect(describeProjectPolicy(p)).toContain("no purix.policy.json");
    });
  });
  it("an unreadable or wrong file is the standard profile and says so, never a weaker one", () => {
    for (const bad of ["{ not json", '{"schema":1,"profile":"lenient"}', '{"schema":1,"allow_everything":true}', "[]", '{"schema":2}']) {
      withDir(bad, (dir) => {
        const p = loadProjectPolicy(dir);
        expect(p.profile).toBe("standard");
        expect(p.source).toBe("default-invalid");
        expect(p.problems.length).toBeGreaterThan(0);
        expect(describeProjectPolicy(p)).toContain("standard");
      });
    }
  });
  it("a profile changes the settings of a check", () => {
    const at = (profile: string) => withDirResult(`{"schema":1,"profile":"${profile}"}`);
    expect(at("relaxed").settings.diffBudget.warnLines).toBeGreaterThan(at("standard").settings.diffBudget.warnLines);
    expect(at("strict").settings.diffBudget.warnLines).toBeLessThan(at("standard").settings.diffBudget.warnLines);
    expect(at("strict").settings.licence.deny).toContain("reciprocal");
    expect(at("standard").settings.licence.deny).not.toContain("reciprocal");
    expect(at("standard").settings.licence.deny).toContain("restricted");
    expect(at("relaxed").settings.licence.deny).toEqual(["forbidden"]);
  });
  it("the default profile's numbers are the published ones (400 and 1,000 changed lines)", () => {
    expect(PROFILE_SETTINGS.standard.diffBudget).toEqual({ warnLines: 400, largeLines: 1000 });
  });
  it("a file can tighten a setting but never loosen it", () => {
    const tight = withDirResult('{"schema":1,"profile":"standard","diff_budget":{"warn_lines":300,"large_lines":600},"licences":{"deny":["MPL-2.0"]},"waiver_max_days":30}');
    expect(tight.source).toBe("file");
    expect(tight.settings.diffBudget).toEqual({ warnLines: 300, largeLines: 600 });
    expect(tight.settings.licence.denyIds).toContain("MPL-2.0");
    expect(tight.settings.waiverMaxDays).toBe(30);
    const loose = withDirResult('{"schema":1,"profile":"standard","diff_budget":{"warn_lines":5000,"large_lines":9000},"waiver_max_days":9999}');
    expect(loose.settings.diffBudget).toEqual({ warnLines: 400, largeLines: 1000 });
    expect(loose.settings.waiverMaxDays).toBe(PROFILE_SETTINGS.standard.waiverMaxDays);
    expect(loose.problems.join(" ")).toContain("stricter");
  });
  it("there is no key by which a file reaches the trust-gate floor", () => {
    withDir('{"schema":1,"profile":"relaxed","floor":[]}', (dir) => expect(loadProjectPolicy(dir).source).toBe("default-invalid"));
    withDir('{"schema":1,"profile":"relaxed","floor_paths":[]}', (dir) => expect(loadProjectPolicy(dir).source).toBe("default-invalid"));
  });
});

function withDirResult(file: string) {
  let out!: ReturnType<typeof loadProjectPolicy>;
  withDir(file, (dir) => { out = loadProjectPolicy(dir); });
  return out;
}
