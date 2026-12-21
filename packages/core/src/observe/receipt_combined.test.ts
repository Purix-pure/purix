// src/observe/receipt_combined.test.ts
//
// Session M. One real receipt carries all three additions at once: C1's edit path (`edit_path`), C2's file fingerprint (`covered_files`)
// and D's label. Real store, real landing, real ledger, real files.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, writeManifest } from "../manifest/store";
import { recordEvent } from "../manifest/events";
import { recordLandedChange } from "../state/landed_change";
import { computeSyncHash } from "../state/hash";
import { resolveSharedStateDir } from "../state/git_common_dir";
import { fingerprintText, projectStateFromDisk } from "../state/fresh";
import { receiptLabel } from "../state/receipt_label";
import { safeRmSync } from "../platform/fs_retry.js";
import { withChange } from "./change_context";
import { openLedger } from "./ledger_reader";
import type { ManifestEntry } from "../manifest/schema";

let root: string;
let cwd: string;
const content = "export const a = 2;\n";
beforeEach(() => {
  cwd = process.cwd();
  root = realpathSync(mkdtempSync(join(tmpdir(), "purix-combined-")));
  mkdirSync(join(root, "src"));
  process.chdir(root);
});
afterEach(() => { closeDb(); process.chdir(cwd); safeRmSync(root); });

describe("one receipt: C1 edit path + C2 fingerprint + D label", () => {
  it("all three read back from the same landed change, and the label follows the file", () => {
    writeFileSync(join(root, "src/a.ts"), content);
    writeManifest({ component_id: "alpha", component_type: "module", current_version: 2, schema_version: 4, parts: { tools: [], config: {} }, files: ["src/a.ts"], depends_on: [], depended_on_by: [], version_history: [], verification_status: "pass", last_synced_hash: computeSyncHash([{ path: "src/a.ts", content }]) } as unknown as ManifestEntry);
    withChange(() => {
      recordEvent("verification_pass", { component_id: "alpha", operation: "update_prompt_text", detail: { stage: "direct_patch" } });
      recordLandedChange({ kind: "ingest", component_id: "alpha", version: 2, operation: "update_prompt_text", source: "claude-code", edit_path: "agent_edit" }, root);
    });
    closeDb();
    const ledger = openLedger(resolveSharedStateDir(root))!;
    try {
      const c = ledger.changes().find((x) => x.landedKind === "ingest")!;
      expect(c.editPath).toBe("agent_edit");
      expect(c.coveredFiles).toEqual({ "src/a.ts": fingerprintText(content) });
      const label = () => receiptLabel({ landed: true, coveredFiles: c.coveredFiles }, projectStateFromDisk(root)).label;
      expect(label()).toBe("still valid");
      writeFileSync(join(root, "src/a.ts"), "export const a = 3;\n");
      expect(label()).toBe("files changed since");
    } finally { ledger.close(); }
  });
});
