// Child process for commit_change_set_items_kill.test.ts. Not a test itself.
// Takes the repository lock, starts landing a MIXED set (one modify, one create, one adopt) and kills ITSELF (SIGKILL: no cleanup, no
// finally, no exit handlers) at the point named by `mode`. What is left on disk and in the store is what a real crash leaves.
// Writes through fs.writeSync(1, ...) because core does not use process.stdout.write (single-point rule R1).
import { readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { acquireRepoLock } from "../state/repo_lock.js";
import { atomicWriteFile } from "../platform/atomic_write.js";
import { listManifest, readManifest } from "./store.js";
import { buildAdoptedEntry } from "./adopt.js";
import { landVerifiedChangeSet } from "./commit_change_set_items.js";
import type { VerifiedChangeSet } from "../entrypoints/change_set.js";

const [mode, dir] = process.argv.slice(2) as [string, string];
process.chdir(dir);
acquireRepoLock(dir);
const text = (p: string): string => readFileSync(join(dir, p), "utf8");
const die = (): never => {
  writeSync(1, JSON.stringify({ reached: mode }) + "\n");
  process.kill(process.pid, "SIGKILL");
  throw new Error("unreachable");
};

const set = {
  changeSetId: "chg-mixed000001",
  landing: [
    { kind: "modify", stepId: "m", params: { componentId: "alpha", entry: readManifest("alpha")!, beforeSnapshot: [{ path: "src/a.ts", content: text("src/a.ts") }], finalFiles: [{ path: "src/a.ts", new_content: "export const a = 1;\n" }], operation: "update_prompt_text", patchRef: "v2-set", contractChanged: false, provenance: { source_type: "instruction", source_agent: "kill-test" }, targetDir: dir, reRunCommandHint: "x" } },
    { kind: "create", stepId: "c", plan: { component_id: "gamma", component_type: "module", files: [{ path: "src/g1.ts", starter_content: "export const g1 = 1;\n" }, { path: "src/g2.ts", starter_content: "export const g2 = 2;\n" }], depends_on: [] }, verificationStatus: "pending" },
    { kind: "adopt", stepId: "a", adopted: buildAdoptedEntry({ file: "src/legacy.ts", manifest: listManifest(), baseDir: dir }) },
  ],
} as unknown as VerifiedChangeSet;

// "after-N-files": die right after the Nth file is written (the set writes three: alpha's file, then the two files of the create).
const afterFiles = /^after-(\d)-files$/.exec(mode);
let written = 0;
const writer = (async (path: string, data: string) => {
  atomicWriteFile(String(path), String(data));
  written++;
  if (afterFiles && written === Number(afterFiles[1])) die();
}) as never;

const result = await landVerifiedChangeSet(set, {
  targetDir: dir,
  testHooks: {
    writeFile: writer,
    afterJournal: mode === "after-journal" ? die : undefined,
    beforeCommit: mode === "before-commit" ? die : undefined,
    insideCommit: mode === "inside-commit" ? die : undefined,
    afterCommit: mode === "after-commit" ? die : undefined,
  },
});
writeSync(1, JSON.stringify({ reached: "finished", ok: result.ok, ...(result.ok ? {} : { reason: result.reason }) }) + "\n");
