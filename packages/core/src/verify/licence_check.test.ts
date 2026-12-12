// S4.11: licence of each ADDED dependency against the policy profile. Offline: it reads the licence from the installed package, so
// nothing is sent anywhere. An unknown or unreadable licence is "not checked", never a pass. Report only.
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { checkLicences, classifyLicence } from "./licence_check.js";
import { PROJECT_POLICY_FILE } from "../config/project_policy.js";
import { WAIVERS_FILE } from "../gates/waivers.js";

const NOW = new Date("2026-11-28T12:00:00Z");
function project(files: Record<string, string>, fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "licence-"));
  try {
    for (const [p, t] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), t); }
    fn(dir);
  } finally { safeRmSync(dir, { recursive: true, force: true }); }
}
const pj = (deps: Record<string, string>) => JSON.stringify({ name: "app", dependencies: deps });
const installed = (name: string, license: unknown) => ({ [`node_modules/${name}/package.json`]: JSON.stringify({ name, version: "1.0.0", license }) });
const change = (before: object | null, after: object) => [{ path: "package.json", before: before === null ? null : JSON.stringify(before), after: JSON.stringify(after) }];

describe("classifyLicence", () => {
  it("uses Google's classes: AGPL forbidden, GPL and LGPL restricted, MPL/EPL/CDDL reciprocal, MIT and Apache ok", () => {
    expect(classifyLicence("AGPL-3.0-only")).toBe("forbidden");
    expect(classifyLicence("GPL-3.0-or-later")).toBe("restricted");
    expect(classifyLicence("LGPL-2.1")).toBe("restricted");
    expect(classifyLicence("MPL-2.0")).toBe("reciprocal");
    expect(classifyLicence("EPL-2.0")).toBe("reciprocal");
    expect(classifyLicence("MIT")).toBe("ok");
    expect(classifyLicence("Apache-2.0")).toBe("ok");
    expect(classifyLicence("BSD-3-Clause")).toBe("ok");
  });
  it("handles SPDX expressions: OR takes the easiest choice, AND the hardest, WITH keeps the base licence", () => {
    expect(classifyLicence("(MIT OR GPL-3.0)")).toBe("ok");
    expect(classifyLicence("(GPL-2.0 AND MIT)")).toBe("restricted");
    expect(classifyLicence("GPL-2.0 WITH Classpath-exception-2.0")).toBe("restricted");
    expect(classifyLicence("GPL-3.0+")).toBe("restricted");
  });
  it("anything it does not recognise is unknown, never ok", () => {
    for (const s of ["SEE LICENSE IN LICENSE.md", "UNLICENSED", "Proprietary", "", "WTF-Public-9"]) expect(classifyLicence(s)).toBe("unknown");
  });
});

describe("checkLicences (profile decides what is flagged)", () => {
  const deps = { "left-pad": "1", "gpl-lib": "1", "mpl-lib": "1", "agpl-lib": "1" };
  const files = { "package.json": pj(deps), ...installed("left-pad", "MIT"), ...installed("gpl-lib", "GPL-3.0"), ...installed("mpl-lib", "MPL-2.0"), ...installed("agpl-lib", "AGPL-3.0") };
  const added = change({ name: "app", dependencies: {} }, { name: "app", dependencies: deps });
  const profile = (p: string) => ({ [PROJECT_POLICY_FILE]: JSON.stringify({ schema: 1, profile: p }) });

  it("standard flags AGPL and GPL, not MPL and not MIT", () => {
    project(files, (dir) => {
      const r = checkLicences(added, dir, NOW);
      expect(r.findings.map((f) => f.message.match(/"([^"]+)"/)?.[1]).sort()).toEqual(["agpl-lib", "gpl-lib"]);
      expect(r.findings.every((f) => f.rule === "licence" && f.path === "package.json")).toBe(true);
    });
  });
  it("relaxed flags only AGPL; strict adds MPL", () => {
    project({ ...files, ...profile("relaxed") }, (dir) => expect(checkLicences(added, dir, NOW).findings).toHaveLength(1));
    project({ ...files, ...profile("strict") }, (dir) => expect(checkLicences(added, dir, NOW).findings).toHaveLength(3));
  });
  it("a licence the policy file names is denied by id", () => {
    project({ ...files, [PROJECT_POLICY_FILE]: JSON.stringify({ schema: 1, profile: "relaxed", licences: { deny: ["MIT"] } }) }, (dir) => {
      expect(checkLicences(added, dir, NOW).findings.map((f) => f.message).join(" ")).toContain("left-pad");
    });
  });
  it("only ADDED dependencies are judged; an old GPL one is left alone", () => {
    project(files, (dir) => {
      const r = checkLicences(change({ dependencies: { "gpl-lib": "1" } }, { dependencies: { "gpl-lib": "1", "left-pad": "1" } }), dir, NOW);
      expect(r.findings).toEqual([]);
    });
  });
  it("unknown licence and not-installed package are 'not checked', never a pass or a finding", () => {
    project({ "package.json": pj({ a: "1", b: "1" }), ...installed("a", "SEE LICENSE IN LICENSE") }, (dir) => {
      const r = checkLicences(change({ dependencies: {} }, { dependencies: { a: "1", b: "1" } }), dir, NOW);
      expect(r.findings).toEqual([]);
      expect(r.notChecked.join("\n")).toContain('"a"');
      expect(r.notChecked.join("\n")).toContain('"b"');
      expect(r.notChecked.join("\n")).toContain("not installed");
    });
  });
  it("reads the legacy `licenses` array and the {type} object form", () => {
    project({ "package.json": pj({ a: "1", b: "1" }), "node_modules/a/package.json": JSON.stringify({ licenses: [{ type: "GPL-2.0" }] }), ...installed("b", { type: "GPL-3.0" }) }, (dir) => {
      expect(checkLicences(change({ dependencies: {} }, { dependencies: { a: "1", b: "1" } }), dir, NOW).findings).toHaveLength(2);
    });
  });
  it("a package in a nested package folder is found under that folder's node_modules", () => {
    const fx = { "packages/x/package.json": pj({ gpl: "1" }), "packages/x/node_modules/gpl/package.json": JSON.stringify({ license: "GPL-3.0" }) };
    project(fx, (dir) => {
      const r = checkLicences([{ path: "packages/x/package.json", before: JSON.stringify({ dependencies: {} }), after: pj({ gpl: "1" }) }], dir, NOW);
      expect(r.findings).toHaveLength(1);
    });
  });
  it("an active waiver shows the finding as waived with owner and expiry; an expired one does not", () => {
    const w = (expires: string) => ({ [WAIVERS_FILE]: JSON.stringify({ schema: 1, waivers: [{ id: "w1", rule: "licence", path: "package.json", reason: "legal ok", owner: "ana", created: "2026-11-01", expires }] }) });
    project({ ...files, ...w("2026-12-31") }, (dir) => {
      const r = checkLicences(added, dir, NOW);
      expect(r.findings.filter((f) => f.message.startsWith("[waived")).length).toBe(2);
      expect(r.findings.find((f) => f.message.startsWith("[waived"))?.message).toContain("ana");
    });
    project({ ...files, ...w("2026-11-20") }, (dir) => {
      const r = checkLicences(added, dir, NOW);
      expect(r.findings.some((f) => f.message.startsWith("[waived"))).toBe(false);
      expect(r.findings).toHaveLength(2);
    });
  });
});

describe("checkLicences: Python requirements", () => {
  const dist = (name: string, lic: string) => ({ [`.venv/lib/python3.12/site-packages/${name}-1.0.dist-info/METADATA`]: `Metadata-Version: 2.1\nName: ${name}\nVersion: 1.0\n${lic}\n` });
  it("reads License-Expression, License and the OSI classifier from installed metadata", () => {
    project({ ...dist("copyleft", "License-Expression: GPL-3.0-only"), ...dist("fine", "License: MIT"), ...dist("viaclass", "Classifier: License :: OSI Approved :: GNU General Public License v3 (GPLv3)") }, (dir) => {
      const r = checkLicences([{ path: "requirements.txt", before: "", after: "copyleft==1.0\nfine==1.0\nviaclass==1.0\nmissing==2\n" }], dir, NOW);
      expect(r.findings.map((f) => f.message.match(/"([^"]+)"/)?.[1]).sort()).toEqual(["copyleft", "viaclass"]);
      expect(r.notChecked.join(" ")).toContain('"missing"');
    });
  });
  it("normalises the package name (Foo_Bar matches foo-bar)", () => {
    project(dist("Foo_Bar", "License: GPL-3.0"), (dir) => {
      expect(checkLicences([{ path: "requirements.txt", before: "", after: "foo-bar>=1\n" }], dir, NOW).findings).toHaveLength(1);
    });
  });
});

describe("the licence rule inside reviewChange (S4.11 through the shared review)", () => {
  it("a GPL dependency added in a change shows up as a licence finding, and the profile file changes the outcome", async () => {
    const { reviewChange } = await import("./change_review.js");
    const fx = { "package.json": pj({ gpl: "1" }), ...installed("gpl", "GPL-3.0") };
    const files = [{ path: "package.json", before: JSON.stringify({ dependencies: {} }), after: pj({ gpl: "1" }) }];
    project(fx, (dir) => expect(reviewChange({ files, baseDir: dir }).findings.some((f) => f.rule === "licence")).toBe(true));
    project({ ...fx, [PROJECT_POLICY_FILE]: JSON.stringify({ schema: 1, profile: "relaxed" }) }, (dir) => expect(reviewChange({ files, baseDir: dir }).findings.some((f) => f.rule === "licence")).toBe(false));
  });
});
