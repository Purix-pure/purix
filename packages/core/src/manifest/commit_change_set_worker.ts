// Child process for commit_change_set_kill.test.ts. Not a test itself.
// Takes the repository lock, starts landing a two-component change set, and kills ITSELF (SIGKILL: no cleanup, no finally, no exit
// handlers) at the point named by `mode`. Whatever is left on disk and in the store is what a real crash leaves.
// Writes through fs.writeSync(1, ...) because core does not use process.stdout.write (single-point rule R1).
import { writeSync } from "node:fs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { acquireRepoLock } from "../state/repo_lock.js";
import { atomicWriteFile } from "../platform/atomic_write.js";
import { readManifest } from "./store.js";
import { landChangeSet } from "./commit_change_set.js";
import type { CommitVersionedChangeParams } from "./commit_and_cascade.js";

const [mode, dir] = process.argv.slice(2) as [string, string];
process.chdir(dir);
acquireRepoLock(dir);

const text = (p: string): string => readFileSync(join(dir, p), "utf8");
const die = (): never => {
  writeSync(1, JSON.stringify({ reached: mode }) + "\n");
  process.kill(process.pid, "SIGKILL");
  throw new Error("unreachable");
};

const base = { operation: "update_prompt_text", patchRef: "v2-set", contractChanged: false, provenance: { source_type: "instruction" as const, source_agent: "kill-test" }, targetDir: dir, reRunCommandHint: '"purix change"' };
const inputs: CommitVersionedChangeParams[] = [
  { ...base, componentId: "alpha", entry: readManifest("alpha")!, beforeSnapshot: [{ path: "src/a1.ts", content: text("src/a1.ts") }, { path: "src/a2.ts", content: text("src/a2.ts") }], finalFiles: [{ path: "src/a1.ts", new_content: "export const a1 = 1;\n" }, { path: "src/a2.ts", new_content: "export const a2 = 1;\n" }, { path: "src/added.ts", new_content: "export const added = true;\n" }], newFilePaths: ["src/added.ts"] },
  { ...base, componentId: "beta", entry: readManifest("beta")!, beforeSnapshot: [{ path: "src/b.ts", content: text("src/b.ts") }], finalFiles: [{ path: "src/b.ts", new_content: "export const b = 1;\n" }] },
];

// "after-N-files": die right after the Nth file is written (N = 1, 2 or 3; the set writes four).
const afterFiles = /^after-(\d)-files$/.exec(mode);
let written = 0;
const writer = (async (path: string, data: string) => {
  atomicWriteFile(String(path), String(data));
  written++;
  if (afterFiles && written === Number(afterFiles[1])) die();
}) as never;

await landChangeSet(inputs, {
  changeSetId: "chg-kill000001",
  testHooks: {
    writeFile: writer,
    afterJournal: mode === "after-journal" ? die : undefined,
    beforeCommit: mode === "before-commit" ? die : undefined,
    insideCommit: mode === "inside-commit" ? die : undefined,
    afterCommit: mode === "after-commit" ? die : undefined,
  },
});
writeSync(1, JSON.stringify({ reached: "finished" }) + "\n");
