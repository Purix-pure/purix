// S1.7 (round 5, session N2): the guard. A core test must not leave files in a home folder it did not create.
//
// Run on its own, with plain `node --test`, some core test files used to write into the real ~/.purix (the login, the credential key, the trusted
// custom providers, the audit-export key, the machine id, the tool cache). The repo's runner hides this by giving each file an empty home; a plain
// run or a different runner does not. Found in round 4 by session K; the writers were found in round 5 by running every file alone in an empty home.
//
// What this test does:
//  1. proves the detector: a file that writes into the home is caught, a clean file is not, and a file that imports test-support/isolated_home.js
//     first is clean even when it writes into the home;
//  2. keeps the known writers isolated (each must still import the helper first);
//  3. the full sweep (every core test file alone, in an empty home) is the same check on all 400-odd files. It takes several minutes, so it runs
//     when PURIX_TEST_HOME_SWEEP=1 (or with `node --import tsx scripts/check-core-test-homes.ts`), not on every `pnpm test`.
import "./isolated_home.js"; // the guard's own fixtures write into a home too
import { describe, test } from "node:test";
import { expect } from "expect";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { leftBehind, runPlain } from "./home_leaks.js";

const here = dirname(fileURLToPath(import.meta.url));
const coreRoot = join(here, "..", "..");
const HELPER_URL = pathToFileURL(join(here, "isolated_home.ts")).href;

const WRITES_INTO_HOME = `import { test } from "node:test";\nimport { mkdirSync, writeFileSync } from "node:fs";\nimport { homedir } from "node:os";\nimport { join } from "node:path";\ntest("writes", () => { mkdirSync(join(homedir(), ".purix"), { recursive: true }); writeFileSync(join(homedir(), ".purix", "secrets.master.key"), "x"); });\n`;

/** The core test files that were found writing into the home (round 5). Each must keep importing the helper first. */
export const KNOWN_HOME_WRITERS = [
  "src/cli-io/notify.test.ts", "src/entrypoints/check.test.ts", "src/language/providers/python.audit.test.ts", "src/language/providers/python_coverage.test.ts",
  "src/language/providers/python_run_tests.test.ts", "src/language/providers/python_tools_broker.test.ts", "src/licensing/tier.test.ts", "src/licensing/tier_signed.test.ts",
  "src/llm/providers_adapters.test.ts", "src/llm/providers.test.ts", "src/platform/atomic_write.test.ts", "src/sandbox/sandbox.test.ts", "src/state/machine_id.test.ts",
  "src/state/scheduler.test.ts", "src/tools/broker.test.ts", "src/tools/installer.test.ts", "src/tools/installer_signal.test.ts", "src/tools/locate.test.ts",
  "src/tools/install_safety.test.ts", "src/tools/semgrep_catalog.test.ts", "src/tools/state.test.ts", "src/tools/t1_project_is_data.test.ts", "src/verify/python_mutation.test.ts",
];

describe("the home-leak detector", () => {
  const dir = mkdtempSync(join(tmpdir(), "purix-leak-fixture-"));
  const fixture = (name: string, body: string): string => {
    const f = join(dir, name);
    writeFileSync(f, body);
    return f;
  };

  test("catches a file that writes into the home", () => {
    const r = runPlain(fixture("leaks.test.mjs", WRITES_INTO_HOME), coreRoot);
    expect(r.exitCode).toBe(0);
    expect(r.left).toEqual([".purix/secrets.master.key"]);
  });

  test("a file that writes nothing into the home is clean", () => {
    const r = runPlain(fixture("clean.test.mjs", `import { test } from "node:test";\ntest("nothing", () => {});\n`), coreRoot);
    expect(r.exitCode).toBe(0);
    expect(r.left).toEqual([]);
  });

  test("importing the helper first makes the same writer clean, in a plain run", () => {
    const r = runPlain(fixture("isolated.test.mjs", `import ${JSON.stringify(HELPER_URL)};\n${WRITES_INTO_HOME}`), coreRoot);
    expect(r.exitCode).toBe(0);
    expect(r.left).toEqual([]);
  });

  test("leftBehind ignores the runtime's own temp folder", () => {
    const h = mkdtempSync(join(tmpdir(), "purix-leak-ignore-"));
    mkdirSync(join(h, "tmp"));
    writeFileSync(join(h, "tmp", "x"), "1");
    expect(leftBehind(h)).toEqual([]);
    rmSync(h, { recursive: true, force: true });
  });

  test("cleanup", () => rmSync(dir, { recursive: true, force: true }));
});

describe("the known writers stay isolated", () => {
  for (const f of KNOWN_HOME_WRITERS) {
    test(`${f} imports the isolation helper before any other import`, () => {
      const lines = readFileSync(join(coreRoot, f), "utf8").split("\n");
      const firstImport = lines.find((l) => /^import /.test(l));
      expect(firstImport).toMatch(/test-support\/isolated_home\.js/);
    });
  }
});

describe("the full sweep", { skip: process.env.PURIX_TEST_HOME_SWEEP === "1" ? false : "set PURIX_TEST_HOME_SWEEP=1 to run every core test file alone in an empty home (several minutes)" }, () => {
  test("no core test file leaves a file in a home folder it did not create", () => {
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const e of readdirSync(join(coreRoot, d), { withFileTypes: true })) {
        const rel = `${d}/${e.name}`;
        if (e.isDirectory()) { if (!rel.includes("conformance/fixtures")) walk(rel); }
        else if (e.name.endsWith(".test.ts")) files.push(rel);
      }
    };
    walk("src");
    const leaks = files.map((f) => runPlain(f, coreRoot)).filter((r) => r.left.length > 0).map((r) => `${r.file}: ${r.left.slice(0, 3).join(", ")}`);
    expect(leaks).toEqual([]);
  });
});
