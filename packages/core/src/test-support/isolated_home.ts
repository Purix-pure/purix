// packages/core/src/test_support/isolated_home.ts
//
// S1.7 (round 5, session N2). A test file that can write into the user's Purix folder (~/.purix: the login, the credential key, the trusted
// custom providers, the audit-export key, the machine id, the tool cache) imports this FIRST. Its only job is to make "plain `node --test`" safe:
// the repo's own runner already gives every test file an empty home through scripts/test-home-preload.mjs, so under the runner this does nothing.
// Run a file on its own, or with another runner, and without this it writes into the real home of whoever ran it, and a later run can then fail
// because of what an earlier one left (K found this in round 4).
//
// Same rule as the preload: HOME, USERPROFILE and the temp folders move inside one throw-away folder that is removed when the process ends, and
// the real home is remembered in PURIX_REAL_HOME for code that must start tools which keep their settings in the real profile.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

export const ISOLATED_HOME_PREFIX = "purix-test-home-";

function isolate(): void {
  if (basename(process.env.HOME ?? "").startsWith(ISOLATED_HOME_PREFIX)) return; // the runner's preload (or an earlier import of this file) already did it
  if (process.env.PURIX_REAL_HOME === undefined) process.env.PURIX_REAL_HOME = process.env.HOME ?? "";
  if (process.env.PURIX_REAL_USERPROFILE === undefined) process.env.PURIX_REAL_USERPROFILE = process.env.USERPROFILE ?? "";
  const home = mkdtempSync(join(tmpdir(), ISOLATED_HOME_PREFIX));
  const tmp = join(home, "tmp");
  mkdirSync(tmp, { recursive: true });
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.TMPDIR = tmp;
  process.env.TEMP = tmp;
  process.env.TMP = tmp;
  process.on("exit", () => {
    try {
      rmSync(home, { recursive: true, force: true });
    } catch {
      // best effort: it is a temp directory
    }
  });
}

isolate();
