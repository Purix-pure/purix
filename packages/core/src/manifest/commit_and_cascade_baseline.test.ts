// R5-N1 / S5.10: the dependents re-check uses the contents from BEFORE the change as its baseline (baselineFromBefore, built by R4-E2 and
// not called until now). Real Mocha runs (skipped, and said so, unless RUNNERS_NODE_MODULES points at a node_modules holding mocha).
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reVerifyCascadeDependents, rememberBeforeForCascade } from "./commit_and_cascade";
import { closeDb, writeManifest } from "./store";
import { safeRmSync } from "../platform/fs_retry.js";
import { typescriptProvider } from "../language/providers/typescript.js";
import type { ManifestEntry } from "./schema";
import { linkNodeModules } from "../sandbox/sandbox.js";

const runners = process.env["RUNNERS_NODE_MODULES"];
const skip = runners && existsSync(join(runners, ".bin", "mocha")) ? false : "set RUNNERS_NODE_MODULES to a node_modules holding mocha";
const realVerify = typescriptProvider.verify;

const LIB_OLD = "exports.add = (a, b) => a + b;\n";
const LIB_NEW = "exports.add = (a, b) => a - b;\n"; // the landed change that breaks the dependent
const LIB_HARMLESS = "exports.add = (a, b) => a + b; // reworded\n";
const DEP = "const { add } = require('./lib');\nexports.three = () => add(1, 2);\n";
const TEST = "const assert = require('node:assert');\nconst { three } = require('./dep');\nit('three is three', () => { assert.strictEqual(three(), 3); });\n";
const ALREADY_BROKEN = "it('already broken', () => { require('node:assert').strictEqual(1, 2); });\n";

let dir: string, prev: string, lines: string[], realLog: typeof console.log;
const row = (id: string, files: string[], over: Partial<ManifestEntry> = {}): ManifestEntry =>
  ({ component_id: id, component_type: "module", current_version: 2, schema_version: 4, parts: { tools: [], config: {} }, files, depends_on: [], depended_on_by: [], version_history: [], verification_status: "pass", last_synced_hash: "x", ...over }) as unknown as ManifestEntry;

beforeEach(() => {
  typescriptProvider.verify = () => ({ status: "pass", isolation: "none" });
  prev = process.cwd();
  dir = mkdtempSync(join(tmpdir(), "purix-cascade-r5-"));
  process.chdir(dir);
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", dependencies: {}, devDependencies: { mocha: "*" } }));
  if (runners) linkNodeModules(runners, join(dir, "node_modules"));
  else symlinkSync("/nonexistent", join(dir, "node_modules"), "junction"); // a dangling link on purpose: no runners installed
  writeFileSync(join(dir, "src", "dep.js"), DEP);
  lines = [];
  realLog = console.log;
  console.log = (...a: unknown[]) => { lines.push(a.join(" ")); };
  writeManifest(row("dep", ["src/dep.js", "src/dep.test.js"], { current_version: 1 }));
});
afterEach(() => { console.log = realLog; typescriptProvider.verify = realVerify; closeDb(); process.chdir(prev); safeRmSync(dir); });

const libEntry = (): ManifestEntry => row("lib", ["src/lib.js"], { depended_on_by: ["dep"] });
const before = [{ path: "src/lib.js", content: LIB_OLD as string | null }];

describe("the dependents re-check judges failures against the code from before the change", { skip }, () => {
  it("a test that really failed before the change is named and forgiven", () => {
    writeFileSync(join(dir, "src", "dep.test.js"), TEST + ALREADY_BROKEN);
    writeFileSync(join(dir, "src", "lib.js"), LIB_HARMLESS);
    reVerifyCascadeDependents(libEntry(), dir, "...", before);
    const out = lines.join("\n");
    expect(out).toContain("✅ dep");
    expect(out).toContain("already failing before this change, so not counted against it: already broken");
  });
  it("a regression the change caused is NOT forgiven", () => {
    writeFileSync(join(dir, "src", "dep.test.js"), TEST);
    writeFileSync(join(dir, "src", "lib.js"), LIB_NEW);
    reVerifyCascadeDependents(libEntry(), dir, "...", before);
    const out = lines.join("\n");
    expect(out).toContain("❌ dep");
    expect(out).toContain("three is three");
    expect(out).not.toContain("already failing before");
  });
  it("a regression is not forgiven even next to a test that was already broken", () => {
    writeFileSync(join(dir, "src", "dep.test.js"), TEST + ALREADY_BROKEN);
    writeFileSync(join(dir, "src", "lib.js"), LIB_NEW);
    reVerifyCascadeDependents(libEntry(), dir, "...", before);
    const out = lines.join("\n");
    expect(out).toContain("❌ dep");
    expect(out).toContain("three is three");
  });
  it("uses what commitVersionedChange remembered for that version, and ignores it for any other version", () => {
    writeFileSync(join(dir, "src", "dep.test.js"), TEST + ALREADY_BROKEN);
    writeFileSync(join(dir, "src", "lib.js"), LIB_HARMLESS);
    rememberBeforeForCascade("lib", 2, before);
    reVerifyCascadeDependents(libEntry(), dir);
    expect(lines.join("\n")).toContain("already failing before this change");
    lines.length = 0;
    rememberBeforeForCascade("lib", 1, before); // a copy for another version: never used
    reVerifyCascadeDependents(libEntry(), dir);
    expect(lines.join("\n")).not.toContain("already failing before");
  });
  it("without the contents from before, the older rule stays: a deterministic regression still fails", () => {
    writeFileSync(join(dir, "src", "dep.test.js"), TEST);
    writeFileSync(join(dir, "src", "lib.js"), LIB_NEW);
    reVerifyCascadeDependents(libEntry(), dir);
    expect(lines.join("\n")).toContain("❌ dep");
  });
});
