// src/observe/ledger_covered_files.test.ts
//
// Session D, job 1. A landed change's receipt fingerprints (C2's `covered_files`) come back through the ledger reader, so the receipt shown to
// a person can be compared with the files on disk. Real store, real landing, real ledger.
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
const entryOf = (content: string): ManifestEntry =>
  ({ component_id: "alpha", component_type: "module", current_version: 2, schema_version: 4, parts: { tools: [], config: {} }, files: ["src/a.ts"], depends_on: [], depended_on_by: [], version_history: [], verification_status: "pass", last_synced_hash: computeSyncHash([{ path: "src/a.ts", content }]) }) as unknown as ManifestEntry;

beforeEach(() => {
  cwd = process.cwd();
  root = realpathSync(mkdtempSync(join(tmpdir(), "purix-covered-")));
  mkdirSync(join(root, "src"));
  process.chdir(root);
});
afterEach(() => { closeDb(); process.chdir(cwd); safeRmSync(root); });

function land(content: string, kind: "modify" | "adopt"): string {
  writeFileSync(join(root, "src/a.ts"), content);
  writeManifest(entryOf(content));
  return withChange(() => {
    recordEvent("verification_pass", { component_id: "alpha", operation: "update_prompt_text", detail: { stage: "direct_patch" } });
    recordLandedChange({ kind, component_id: "alpha", version: 2, operation: "update_prompt_text", source: "claude-code" }, root);
    return "ok";
  });
}

describe("ledger: the receipt's fingerprints", () => {
  it("a landed modify carries covered_files, and the label follows the file on disk", () => {
    land("export const a = 2;\n", "modify");
    closeDb();
    const ledger = openLedger(resolveSharedStateDir(root))!;
    try {
      const c = ledger.changes().find((x) => x.landedKind === "modify")!;
      expect(c.coveredFiles).toEqual({ "src/a.ts": fingerprintText("export const a = 2;\n") });
      const label = () => receiptLabel({ landed: true, coveredFiles: c.coveredFiles }, projectStateFromDisk(root)).label;
      expect(label()).toBe("still valid");
      writeFileSync(join(root, "src/a.ts"), "export const a = 3; // behind Purix's back\n");
      expect(label()).toBe("files changed since");
    } finally { ledger.close(); }
  });

  it("a landing with no fingerprint (an adopt) leaves the field absent, and the label says cannot tell", () => {
    land("export const a = 2;\n", "adopt");
    closeDb();
    const ledger = openLedger(resolveSharedStateDir(root))!;
    try {
      const c = ledger.changes().find((x) => x.landedKind === "adopt")!;
      expect(c.coveredFiles).toBeUndefined();
      expect(receiptLabel({ landed: true, coveredFiles: c.coveredFiles }, projectStateFromDisk(root)).label).toBe("cannot tell");
    } finally { ledger.close(); }
  });
});
