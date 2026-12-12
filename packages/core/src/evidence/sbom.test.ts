// S6.6: a software bill of materials built from the lock files, as CycloneDX 1.6 JSON.
import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { SBOM_FORMAT, SBOM_SPEC_VERSION, buildSbom, purlFor } from "./sbom.js";

const NOW = new Date("2026-11-28T12:00:00Z");
function project(files: Record<string, string>, fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "sbom-"));
  try {
    for (const [p, t] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), t); }
    fn(dir);
  } finally { safeRmSync(dir, { recursive: true, force: true }); }
}
const b64 = (hex: string) => Buffer.from(hex, "hex").toString("base64");
const SHA512_HEX = "ab".repeat(64);

describe("purlFor", () => {
  it("encodes a scoped npm name and normalises a pypi name", () => {
    expect(purlFor("npm", "@babel/core", "7.25.0")).toBe("pkg:npm/%40babel/core@7.25.0");
    expect(purlFor("npm", "left-pad", "1.3.0")).toBe("pkg:npm/left-pad@1.3.0");
    expect(purlFor("pypi", "Foo_Bar.baz", "1.0")).toBe("pkg:pypi/foo-bar-baz@1.0");
  });
});

describe("buildSbom", () => {
  it("names the format and version, and reads package-lock.json with hashes and licences", () => {
    const lock = { lockfileVersion: 3, packages: { "": { name: "app", version: "2.0.0" }, "node_modules/left-pad": { version: "1.3.0", integrity: `sha512-${b64(SHA512_HEX)}`, license: "MIT" }, "node_modules/@scope/x": { version: "0.1.0" }, "node_modules/a/node_modules/left-pad": { version: "1.0.0" }, "node_modules/linked": { link: true, resolved: "../x" } } };
    project({ "package.json": JSON.stringify({ name: "app", version: "2.0.0" }), "package-lock.json": JSON.stringify(lock) }, (dir) => {
      const r = buildSbom(dir, { now: NOW, toolVersion: "9.9.9" });
      expect(SBOM_FORMAT).toBe("CycloneDX");
      expect(SBOM_SPEC_VERSION).toBe("1.6");
      expect(r.bom).toMatchObject({ bomFormat: "CycloneDX", specVersion: "1.6", version: 1 });
      expect(r.bom.metadata.timestamp).toBe("2026-11-28T12:00:00.000Z");
      expect(r.bom.metadata.component).toMatchObject({ type: "application", name: "app", version: "2.0.0" });
      expect(r.bom.metadata.tools.components[0]).toMatchObject({ name: "purix", version: "9.9.9" });
      const names = r.bom.components.map((c) => `${c.name}@${c.version}`);
      expect(names).toEqual(["@scope/x@0.1.0", "left-pad@1.0.0", "left-pad@1.3.0"]);
      const lp = r.bom.components.find((c) => c.version === "1.3.0")!;
      expect(lp["bom-ref"]).toBe("pkg:npm/left-pad@1.3.0");
      expect(lp.hashes).toEqual([{ alg: "SHA-512", content: SHA512_HEX }]);
      expect(lp.licenses).toEqual([{ expression: "MIT" }]);
      expect(r.sources).toEqual(["package-lock.json"]);
    });
  });
  it("reads pnpm-lock.yaml (v9 and v6 key styles) without a YAML library, skipping the snapshots section", () => {
    const pnpm = `lockfileVersion: '9.0'\n\nimporters:\n  .:\n    dependencies:\n      zod:\n        specifier: 3.0.0\n        version: 3.0.0\n\npackages:\n\n  '@babel/core@7.25.0':\n    resolution: {integrity: sha512-${b64(SHA512_HEX)}}\n    engines: {node: '>=6.9.0'}\n\n  zod@3.0.0(peer@1.0.0):\n    resolution: {integrity: sha512-${b64(SHA512_HEX)}}\n\n  /old-style@1.2.3:\n    resolution: {integrity: sha512-${b64(SHA512_HEX)}}\n\nsnapshots:\n\n  zod@3.0.0:\n    dependencies: {}\n`;
    project({ "pnpm-lock.yaml": pnpm }, (dir) => {
      const r = buildSbom(dir, { now: NOW });
      expect(r.bom.components.map((c) => `${c.name}@${c.version}`)).toEqual(["@babel/core@7.25.0", "old-style@1.2.3", "zod@3.0.0"]);
      expect(r.bom.components[0]!.hashes?.[0]?.alg).toBe("SHA-512");
      expect(r.sources).toEqual(["pnpm-lock.yaml"]);
    });
  });
  it("reads yarn.lock v1", () => {
    const yarn = `# yarn lockfile v1\n\n\n"@types/node@^20.0.0", "@types/node@^20.1.0":\n  version "20.5.0"\n  resolved "https://x"\n  integrity sha512-${b64(SHA512_HEX)}\n\nleft-pad@^1.0.0:\n  version "1.3.0"\n`;
    project({ "yarn.lock": yarn }, (dir) => {
      expect(buildSbom(dir, { now: NOW }).bom.components.map((c) => `${c.name}@${c.version}`)).toEqual(["@types/node@20.5.0", "left-pad@1.3.0"]);
    });
  });
  it("reads pinned requirements.txt (with sha256 hashes) and poetry.lock / uv.lock", () => {
    const H = "cd".repeat(32);
    project({
      "requirements.txt": `# c\nrequests==2.31.0 \\\n    --hash=sha256:${H}\nurllib3==2.0.0 ; python_version >= '3.9'\nloose>=1.0\n-r other.txt\n`,
      "poetry.lock": `[[package]]\nname = "attrs"\nversion = "23.1.0"\n\n[[package]]\nname = "Foo_Bar"\nversion = "1.0"\n`,
    }, (dir) => {
      const r = buildSbom(dir, { now: NOW });
      expect(r.bom.components.map((c) => c["bom-ref"])).toEqual(["pkg:pypi/attrs@23.1.0", "pkg:pypi/foo-bar@1.0", "pkg:pypi/requests@2.31.0", "pkg:pypi/urllib3@2.0.0"]);
      expect(r.bom.components.find((c) => c.name === "requests")!.hashes).toEqual([{ alg: "SHA-256", content: H }]);
      expect(r.notPinned).toEqual(["loose>=1.0"]);
    });
  });
  it("says so when there is no lock file, and names lock files it does not read", () => {
    project({ "package.json": "{}", "Cargo.lock": "# lock" }, (dir) => {
      const r = buildSbom(dir, { now: NOW });
      expect(r.bom.components).toEqual([]);
      expect(r.sources).toEqual([]);
      expect(r.notRead).toEqual(["Cargo.lock"]);
      expect(r.summary).toContain("no lock file");
    });
  });
  it("is deterministic: the same inputs give the same bytes", () => {
    project({ "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/a": { version: "1.0.0" } } }) }, (dir) => {
      expect(JSON.stringify(buildSbom(dir, { now: NOW }).bom)).toBe(JSON.stringify(buildSbom(dir, { now: NOW }).bom));
    });
  });
  it("an unreadable lock file is reported, not silently skipped", () => {
    project({ "package-lock.json": "{ nope" }, (dir) => {
      const r = buildSbom(dir, { now: NOW });
      expect(r.problems.join(" ")).toContain("package-lock.json");
      expect(r.bom.components).toEqual([]);
    });
  });
});
