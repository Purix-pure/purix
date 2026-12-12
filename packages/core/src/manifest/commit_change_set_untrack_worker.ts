// Child process for commit_change_set_untrack_kill.test.ts. Not a test itself.
// Takes the repository lock, plans the undo of the set "chg-orig-kill01" (which modified alpha and adopted legacy), starts landing that undo
// (restore alpha's file AND untrack legacy, one landing) and kills ITSELF (SIGKILL: no cleanup, no finally, no exit handlers) at the point
// named by `mode`. What is left on disk and in the store is what a real crash leaves.
// Writes through fs.writeSync(1, ...) because core does not use process.stdout.write (single-point rule R1).
import { writeSync } from "node:fs";
import { acquireRepoLock } from "../state/repo_lock.js";
import { atomicWriteFile } from "../platform/atomic_write.js";
import { planUndoChangeSet, buildUndoSetInputs } from "../entrypoints/undo.js";
import { landChangeSet } from "./commit_change_set.js";

const [mode, dir] = process.argv.slice(2) as [string, string];
process.chdir(dir);
acquireRepoLock(dir);
const die = (): never => {
  writeSync(1, JSON.stringify({ reached: mode }) + "\n");
  process.kill(process.pid, "SIGKILL");
  throw new Error("unreachable");
};

const plan = planUndoChangeSet("chg-orig-kill01", dir);
if (!plan.ok) {
  writeSync(1, JSON.stringify({ reached: "plan-refused", reason: plan.reason }) + "\n");
  process.exit(3);
}
// "after-1-files": die right after the first file is written (the undo writes one: alpha's restored file).
let written = 0;
const writer = (async (path: string, data: string) => {
  atomicWriteFile(String(path), String(data));
  written++;
  if (mode === "after-1-files" && written === 1) die();
}) as never;

const result = await landChangeSet(await buildUndoSetInputs(plan, dir), {
  targetDir: dir,
  changeSetId: "chg-undo-kill01",
  untrack: plan.untrack.map((u) => ({ componentId: u.entry.component_id, expectedVersion: u.expectedVersion })),
  testHooks: {
    writeFile: writer,
    afterJournal: mode === "after-journal" ? die : undefined,
    beforeCommit: mode === "before-commit" ? die : undefined,
    insideCommit: mode === "inside-commit" ? die : undefined,
    afterCommit: mode === "after-commit" ? die : undefined,
  },
});
writeSync(1, JSON.stringify({ reached: "finished", ok: result.ok, ...(result.ok ? {} : { reason: result.reason }) }) + "\n");
