// scripts/check-core-test-homes.ts
//
// S1.7 (round 5, session N2). REPORT-ONLY: runs every core test file ALONE with plain `node --test` in an empty home folder it makes, and lists the
// files each one left there. A file that leaves something wrote into a home folder it did not create; on a developer's machine that is the real
// ~/.purix. Exit code 1 when any file leaves something, so a person (or a later CI job) can see it; nothing wires this into `pnpm test` because the
// sweep takes several minutes. The same sweep is the opt-in test in packages/core/src/test-support/home_isolation.test.ts (PURIX_TEST_HOME_SWEEP=1).
//
//   node --import tsx scripts/check-core-test-homes.ts [--jobs N] [path-prefix ...]
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { leftBehind } from "../packages/core/src/test-support/home_leaks.js";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "core");
const args = process.argv.slice(2);
const jobsAt = args.indexOf("--jobs");
const jobs = jobsAt >= 0 ? Math.max(1, Number.parseInt(args[jobsAt + 1] ?? "2", 10) || 2) : 2;
const prefixes = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--jobs");

const files: string[] = [];
const walk = (d: string): void => {
  for (const e of readdirSync(join(root, d), { withFileTypes: true })) {
    const rel = `${d}/${e.name}`;
    if (e.isDirectory()) {
      if (!rel.includes("conformance/fixtures")) walk(rel);
    } else if (e.name.endsWith(".test.ts")) files.push(rel);
  }
};
walk("src");
const selected = files.sort().filter((f) => prefixes.length === 0 || prefixes.some((p) => f.startsWith(p)));

function probe(file: string): Promise<{ file: string; left: string[] }> {
  return new Promise((resolve) => {
    const home = mkdtempSync(join(tmpdir(), "purix-leak-probe-"));
    mkdirSync(join(home, "tmp"), { recursive: true });
    const { NODE_TEST_CONTEXT: _ignored, ...inherited } = process.env;
    const child = spawn(process.execPath, ["--import", "tsx", "--test", file], {
      cwd: root,
      env: { ...inherited, HOME: home, USERPROFILE: home, TMPDIR: join(home, "tmp"), TEMP: join(home, "tmp"), TMP: join(home, "tmp") },
      stdio: "ignore",
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 240_000);
    child.on("close", () => {
      clearTimeout(timer);
      const left = leftBehind(home);
      rmSync(home, { recursive: true, force: true });
      resolve({ file, left });
    });
  });
}

const results: { file: string; left: string[] }[] = [];
let next = 0;
await Promise.all(
  Array.from({ length: jobs }, async () => {
    while (next < selected.length) {
      const f = selected[next++]!;
      results.push(await probe(f));
    }
  }),
);

const leaky = results.filter((r) => r.left.length > 0).sort((a, b) => a.file.localeCompare(b.file));
console.log(`check-core-test-homes: ${selected.length} core test file(s) run alone in an empty home; ${leaky.length} left files behind.`);
for (const r of leaky) console.log(`  ${r.file}: ${r.left.slice(0, 4).join(", ")}${r.left.length > 4 ? `, … (${r.left.length} files)` : ""}`);
process.exitCode = leaky.length > 0 ? 1 : 0;
