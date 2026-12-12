// src/cli/commands/lock.ts
//
// `purix lock`: write purix.lock.json, the committed record of what Purix governs (a hash per governed file), so
// `purix check --strict` can verify a fresh checkout in CI, where the local store does not exist.
// Reads the store without changing it. Writes only purix.lock.json at the project root.
import type { Command } from "commander";

export function registerLockCommand(program: Command) {
  program
    .command("lock")
    .description("Write purix.lock.json: a hash per governed file, to commit so CI can run \"purix check --strict\" on a fresh checkout")
    .option("--json", "write purix.lock.json as usual and print what was written as one JSON document (schema purix.lock)")
    .action(async (opts: { json?: boolean }) => {
      try {
        const [{ readStoreSnapshot }, lockMod] = await Promise.all([import("@purix/core/manifest/store"), import("@purix/core/state/governed_lock")]);
        const read = readStoreSnapshot();
        if (read.state === "absent") {
          if (opts.json) { await (await import("./data_commands_json.js")).lockFailureJson("none", "No Purix state here, so there is nothing to lock. Run \"purix create\" or \"purix adopt\" first."); return; }
          console.error("🛑 No Purix state here, so there is nothing to lock. Run \"purix create\" or \"purix adopt\" first.");
          process.exitCode = 1;
          return;
        }
        if (read.state === "damaged") {
          const { describeStoreProblem } = await import("@purix/core/platform/disk_full");
          const { storeDirectory } = await import("@purix/core/manifest/store");
          const problem = describeStoreProblem(read.detail, storeDirectory());
          if (opts.json) { await (await import("./data_commands_json.js")).lockFailureJson("damaged", `${problem[0]!.toUpperCase()}${problem.slice(1)} Nothing was written.`); return; }
          console.error(`🛑 ${problem[0]!.toUpperCase()}${problem.slice(1)} Nothing was written.`);
          process.exitCode = 1;
          return;
        }
        if (read.snapshot.manifest.length === 0) {
          if (opts.json) { await (await import("./data_commands_json.js")).lockFailureJson("empty", "No components are registered, so there is nothing to lock. Run \"purix index\", then \"purix adopt <file>\"."); return; }
          console.error("🛑 No components are registered, so there is nothing to lock. Run \"purix index\", then \"purix adopt <file>\".");
          process.exitCode = 1;
          return;
        }
        const lock = lockMod.buildLock(read.snapshot.manifest, process.cwd());
        const path = lockMod.writeLock(process.cwd(), lock);
        const missing = lock.components.flatMap((c) => c.files.filter((f) => f.sha256 === null).map((f) => `${c.component_id}: ${f.path}`));
        if (opts.json) {
          const missingPairs = lock.components.flatMap((c) => c.files.filter((f) => f.sha256 === null).map((f) => ({ component: c.component_id, path: f.path })));
          await (await import("./data_commands_json.js")).lockWrittenJson(lockMod.LOCK_FILENAME, lock.components.length, lock.components.reduce((n, c) => n + c.files.length, 0), missingPairs);
          return;
        }
        console.log(`✅ Wrote ${lockMod.LOCK_FILENAME} (${lock.components.length} component(s), ${lock.components.reduce((n, c) => n + c.files.length, 0)} file(s)). Commit it; CI runs "purix check --strict" against it.`);
        console.log(`   ${path}`);
        if (missing.length > 0) {
          console.log(`  ⚠ ${missing.length} governed file(s) are missing on disk, so they cannot be checked later: ${missing.join(", ")}. Restore them and run \`purix lock\` again.`);
        }
      } catch (err) {
        console.error(`🛑 purix lock failed: ${err instanceof Error ? err.message : String(err)}`);
        process.exitCode = 2;
      }
    });
}
