// `--json` for the commands that act (change, create, modify, delete, undo). WP-3.1 step 5.
//
// While the command runs, everything it would print (progress, the diff, any question) goes to stderr, so the diff is still shown.
// At the end stdout gets one document saying which component records changed. It is read from the store before and after, so it
// does not depend on the path the command took. A command that throws writes no document.
import type { Command } from "commander";
import { emitJson } from "./json_emit.js";
import { ActionResultDoc } from "./json_schemas.js";

async function versions(): Promise<Map<string, number>> {
  const { inspectStore, listManifest } = await import("@purix/core/manifest/store");
  if (inspectStore().state !== "ok") return new Map();
  return new Map(listManifest().map((e) => [e.component_id, e.current_version]));
}

export function addJsonResult(command: Command): Command {
  const realWrite = process.stdout.write;
  let before = new Map<string, number>();
  return command
    .option("--json", "print one JSON result document on stdout; all other output goes to stderr")
    .hook("preAction", async (_this, action) => {
      if (!action.opts().json) return;
      process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write;
      before = await versions();
    })
    .hook("postAction", async (_this, action) => {
      if (!action.opts().json) return;
      const after = await versions();
      process.stdout.write = realWrite;
      const components: { id: string; action: "created" | "updated" | "deleted"; version: number | null }[] = [];
      for (const [id, version] of after) {
        if (!before.has(id)) components.push({ id, action: "created", version });
        else if (before.get(id) !== version) components.push({ id, action: "updated", version });
      }
      for (const id of before.keys()) if (!after.has(id)) components.push({ id, action: "deleted", version: null });
      const exitCode = Number(process.exitCode ?? 0);
      const dryRun = Boolean(action.opts().dryRun);
      const state = components.length > 0 ? "applied" : exitCode !== 0 ? "failed" : dryRun ? "dry_run" : "not_applied";
      await emitJson(ActionResultDoc, `purix.${action.name()}`, exitCode, { state, dryRun, components });
    });
}
