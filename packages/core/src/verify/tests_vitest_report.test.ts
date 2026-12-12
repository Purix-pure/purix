// S4.13: Vitest 5 writes its JSON report to a file and prints only "JSON report written to ...". Purix now gives every Vitest run its own
// `--outputFile` and reads that file, and still reads a report printed on stdout (Vitest 3 and 4, and any older run).
//
// A stub executable stands in for the runner here, so this file runs without Vitest installed. What it replays is the real Vitest report
// captured earlier (test_fixtures/runner_output/vitest.*.json). The real Vitest 3.2.7 and 5.1.2 are exercised by tests_baseline_runners.test.ts
// and mutation_runners.test.ts, which run when RUNNERS_NODE_MODULES points at a node_modules holding them.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "../manifest/store";
import { runTestsWithQuarantine, runMutantTests, vitestReportFile } from "./tests";
import { makeVerificationCopy } from "../sandbox/sandbox.js";
import { safeRmSync } from "../platform/fs_retry.js";

const FIXTURES = join(import.meta.dirname, "test_fixtures", "runner_output");
const skip = process.platform === "win32" ? "the stub runner is a shebang script" : false;

let cwd: string;
let dir: string;
let base: string;
let calls: string;
let log: typeof console.log;
let warn: typeof console.warn;
let logs: string[];

beforeEach(() => {
  cwd = process.cwd();
  dir = mkdtempSync(join(tmpdir(), "purix-vt5-chg-"));
  base = mkdtempSync(join(tmpdir(), "purix-vt5-base-"));
  calls = join(dir, "runner-args.txt");
  logs = [];
  log = console.log;
  warn = console.warn;
  console.log = (...a: unknown[]) => { logs.push(a.join(" ")); };
  console.warn = () => {};
});
afterEach(() => {
  console.log = log;
  console.warn = warn;
  closeDb();
  process.chdir(cwd);
  safeRmSync(dir);
  safeRmSync(base);
});

type Style =
  /** Vitest 5: the report goes to the file named by --outputFile; stdout holds one line. */
  | "file"
  /** Vitest 3 and 4 with no --outputFile support needed: the report is printed. (--outputFile is ignored by this stub.) */
  | "stdout"
  /** Vitest 5 style, but the file is cut off in the middle (a run that was killed). */
  | "file-truncated"
  /** Vitest 5 style, a run that prints the line but writes nothing. */
  | "file-missing";

function project(root: string, style: Style, captured: string): void {
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "a.js"), "exports.a = 1;\n");
  writeFileSync(join(root, "src", "a.test.js"), "// the stub runner never reads this\n");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "p", devDependencies: { vitest: "*" } }));
  mkdirSync(join(root, "node_modules", ".bin"), { recursive: true });
  const bin = join(root, "node_modules", ".bin", "vitest");
  const body = [
    `#!/usr/bin/env node`,
    `const fs = require("node:fs");`,
    `fs.appendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(" ") + "\\n");`,
    `const f = JSON.parse(fs.readFileSync(${JSON.stringify(join(FIXTURES, `vitest.${captured}.json`))}, "utf8"));`,
    `const arg = process.argv.find((a) => a.startsWith("--outputFile="));`,
    `const style = ${JSON.stringify(style)};`,
    `if (style === "stdout" || !arg) process.stdout.write(f.stdout);`,
    `else {`,
    `  const file = arg.slice("--outputFile=".length);`,
    `  if (style === "file") fs.writeFileSync(file, f.stdout);`,
    `  if (style === "file-truncated") fs.writeFileSync(file, f.stdout.slice(0, Math.floor(f.stdout.length / 2)));`,
    `  process.stdout.write("JSON report written to " + file + "\\n");`,
    `}`,
    `process.exit(f.exitCode);`,
    ``,
  ].join("\n");
  writeFileSync(bin, body);
  chmodSync(bin, 0o755);
}
const argLines = (): string[] => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []);
const leftovers = (root: string): string[] => readdirSync(root).filter((n) => n.startsWith(".purix-vitest-"));

describe("Vitest report read from the file Vitest 5 writes", { skip }, () => {
  it("a passing run is a pass with its tests counted, and the report file is gone afterwards", () => {
    project(dir, "file", "passed");
    process.chdir(dir);
    const r = runTestsWithQuarantine("vt5-pass", ["src/a.js"], dir);
    expect(r.status).toBe("pass");
    expect(r.counts).toEqual({ passed: 1, failed: 0, skipped: 0 });
    expect(argLines()[0]).toMatch(/^run --reporter=json --outputFile=.*\.purix-vitest-[0-9a-f]{12}\.json /);
    expect(leftovers(dir)).toEqual([]);
  });

  it("a failing run fails and NAMES the test (before this, a Vitest 5 failure named no test)", () => {
    project(dir, "file", "failed");
    process.chdir(dir);
    const r = runTestsWithQuarantine("vt5-fail", ["src/a.js"], dir);
    expect(r.status).toBe("fail");
    expect(r.reason).toContain("broken");
    expect(leftovers(dir)).toEqual([]);
  });

  it("a run with every test skipped is NOT TESTED, read from the file", () => {
    project(dir, "file", "all-skipped");
    process.chdir(dir);
    const r = runTestsWithQuarantine("vt5-skipped", ["src/a.js"], dir);
    expect(r.status).toBe("no_tests");
    expect(r.notRun).toBe("all_skipped");
  });

  it("a report printed on stdout is still read (Vitest 3 and 4)", () => {
    project(dir, "stdout", "passed");
    process.chdir(dir);
    const r = runTestsWithQuarantine("vt3-pass", ["src/a.js"], dir);
    expect(r.status).toBe("pass");
    expect(r.counts).toEqual({ passed: 1, failed: 0, skipped: 0 });
    expect(leftovers(dir)).toEqual([]);
  });

  it("a report file cut off by a killed run is never read as a pass", () => {
    project(dir, "file-truncated", "passed");
    process.chdir(dir);
    const r = runTestsWithQuarantine("vt5-cut", ["src/a.js"], dir);
    // Exit code 0, nothing countable: NOT TESTED, never "pass". (The same rule as a runner that printed nothing.)
    expect(r.status).toBe("no_tests");
    expect(r.notRun).toBe("no_tests_ran");
    expect(leftovers(dir)).toEqual([]);
  });

  it("a run that wrote no file and failed (exit 1) stays a failure with the runner's own words", () => {
    project(dir, "file-missing", "failed");
    process.chdir(dir);
    const r = runTestsWithQuarantine("vt5-nofile", ["src/a.js"], dir);
    expect(r.status).toBe("fail");
    expect(leftovers(dir)).toEqual([]);
  });

  it("the baseline compare reads the file too: a test that fails on the unmodified code is forgiven and named, one it broke blocks", () => {
    // Changed copy and baseline copy both run the same failing report: "broken" fails in both, so it is pre-existing.
    project(dir, "file", "failed");
    project(base, "file", "failed");
    process.chdir(dir);
    const r = runTestsWithQuarantine("vt5-base", ["src/a.js"], dir, { baseline: () => makeVerificationCopy(base) });
    expect(r.status).toBe("pass");
    expect(r.preExistingFailures).toEqual(["broken"]);
    // One run of the changed copy, then the baseline runs (its own copy has its own argument log); no file left in either.
    expect(leftovers(dir)).toEqual([]);
    expect(leftovers(base)).toEqual([]);
  });

  it("a failure the unmodified code does not show blocks even when read from the file", () => {
    project(dir, "file", "failed");
    project(base, "file", "passed");
    process.chdir(dir);
    const r = runTestsWithQuarantine("vt5-base-own", ["src/a.js"], dir, { baseline: () => makeVerificationCopy(base) });
    expect(r.status).toBe("fail");
    expect(r.reason).toContain("this change broke them");
    expect(r.reason).toContain("broken");
  });

  it("a mutant run reads the file: a failing test names the mutant as killed", () => {
    project(dir, "file", "failed");
    const out = runMutantTests(["src/a.test.js"], dir);
    expect(out.outcome.kind).toBe("killed");
    expect(leftovers(dir)).toEqual([]);
  });

  it("a mutant run whose report cannot be read is not counted as killed", () => {
    project(dir, "file-truncated", "failed");
    const out = runMutantTests(["src/a.test.js"], dir);
    expect(out.outcome.kind).not.toBe("killed");
    expect(leftovers(dir)).toEqual([]);
  });
});

describe("vitestReportFile", () => {
  it("is a fresh path inside the folder it is given, on every call", () => {
    const a = vitestReportFile("/some/dir");
    const b = vitestReportFile("/some/dir");
    expect(a).not.toBe(b);
    expect(a.replace(/\\/g, "/").replace(/^[A-Za-z]:/, "")).toMatch(/^\/some\/dir\/\.purix-vitest-[0-9a-f]{12}\.json$/);
  });
});
