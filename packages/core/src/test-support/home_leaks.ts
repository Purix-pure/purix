// packages/core/src/test-support/home_leaks.ts
//
// S1.7 (round 5, session N2): finds the files a test run leaves in a home folder. Used by the guard test and by scripts/check-core-test-homes.ts.
// The question it answers: "was anything written into a home folder that this run did not create?" A test file is run on its own with plain
// `node --test` (no preload, no runner) and an EMPTY home that the checker made; whatever is in it afterwards was written by the test or by the
// code it ran. Files the language runtime itself keeps under `tmp/` and `.npm/` are not Purix's and are ignored.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const IGNORED = [/^tmp(\/|$)/, /^\.npm(\/|$)/, /^\.cache(\/|$)/];

/** Every file under `home` (relative, forward slashes) that is not on the ignore list. */
export function leftBehind(home: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const rel = relative(home, full).split("\\").join("/");
      if (IGNORED.some((r) => r.test(rel))) continue;
      if (statSync(full).isDirectory()) walk(full);
      else out.push(rel);
    }
  };
  walk(home);
  return out.sort();
}

export interface PlainRun {
  file: string;
  exitCode: number | null;
  /** What was left in the empty home, as paths relative to it. Empty when the file left nothing. */
  left: string[];
}

/** Runs one test file the plain way, in an empty home this function creates and removes. */
export function runPlain(file: string, cwd: string, timeoutMs = 240_000): PlainRun {
  const home = mkdtempSync(join(tmpdir(), "purix-leak-probe-"));
  try {
    mkdirSync(join(home, "tmp"), { recursive: true });
    // NODE_TEST_CONTEXT is set inside a running test; left in, the inner `node --test` would act as a child of it and run nothing.
    const { NODE_TEST_CONTEXT: _ignored, ...inherited } = process.env;
    const r = spawnSync(process.execPath, ["--import", "tsx", "--test", file], {
      cwd,
      env: { ...inherited, HOME: home, USERPROFILE: home, TMPDIR: join(home, "tmp"), TEMP: join(home, "tmp"), TMP: join(home, "tmp") },
      timeout: timeoutMs,
      stdio: "ignore",
    });
    return { file, exitCode: r.status, left: leftBehind(home) };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
