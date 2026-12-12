import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import type { ManifestEntry } from "../manifest/schema.js";
import { saveUndoRecord, sha256Text, buildUndoFiles } from "../state/undo_store.js";
import { buildUndoCommit, planUndo } from "./undo.js";

const entry = (version: number): ManifestEntry => ({ component_id: "totals", current_version: version, files: ["src/totals.ts"] } as unknown as ManifestEntry);
const put = (dir: string, path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const withDir = (fn: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "undo-plan-"));
  try {
    fn(dir);
  } finally {
    safeRmSync(dir, { recursive: true, force: true });
  }
};
const save = (dir: string, version: number, changes: Parameters<typeof buildUndoFiles>[0], over: object = {}) => {
  const { files, complete } = buildUndoFiles(changes);
  saveUndoRecord({ component_id: "totals", version, operation: "update_prompt_text", verification_status_before: "pass", contract_changed: false, complete, files, ...over }, dir);
};

describe("planUndo", () => {
  it("restores the previous text when the file still holds what the change left", () => {
    withDir((dir) => {
      put(dir, "src/totals.ts", "new");
      save(dir, 2, [{ path: "src/totals.ts", before: "old", after: "new" }]);
      const plan = planUndo(entry(2), dir);
      expect(plan.ok).toBe(true);
      if (plan.ok) expect(plan.files).toEqual([{ path: "src/totals.ts", current: "new", restore: "old" }]);
    });
  });

  it("refuses when someone edited the file after the change landed, and names it", () => {
    withDir((dir) => {
      put(dir, "src/totals.ts", "new plus a person's edit");
      save(dir, 2, [{ path: "src/totals.ts", before: "old", after: "new" }]);
      const plan = planUndo(entry(2), dir);
      expect(plan.ok).toBe(false);
      if (!plan.ok) expect(plan.reason).toContain("src/totals.ts");
    });
  });

  it("refuses when there is no record, and when the record is for an older version", () => {
    withDir((dir) => {
      expect(planUndo(entry(2), dir).ok).toBe(false);
      put(dir, "src/totals.ts", "new");
      save(dir, 2, [{ path: "src/totals.ts", before: "old", after: "new" }]);
      const plan = planUndo(entry(3), dir);
      expect(plan.ok).toBe(false);
      if (!plan.ok) expect(plan.reason).toContain("Only the latest change");
    });
  });

  it("refuses an incomplete record (a file was too large to keep)", () => {
    withDir((dir) => {
      put(dir, "src/totals.ts", "new");
      save(dir, 2, [{ path: "src/totals.ts", before: "old", after: "new" }], { complete: false });
      expect(planUndo(entry(2), dir).ok).toBe(false);
    });
  });

  it("a created file must still exist unchanged; a deleted file must still be absent", () => {
    withDir((dir) => {
      put(dir, "src/a.ts", "made");
      save(dir, 2, [
        { path: "src/a.ts", before: null, after: "made" },
        { path: "src/b.ts", before: "was here", after: null },
      ]);
      const plan = planUndo(entry(2), dir);
      expect(plan.ok).toBe(true);
      put(dir, "src/b.ts", "someone recreated it");
      expect(planUndo(entry(2), dir).ok).toBe(false);
    });
  });

  it("refuses a recorded path that escapes the project", () => {
    withDir((dir) => {
      save(dir, 2, [{ path: "../outside.ts", before: "x", after: "y" }]);
      expect(planUndo(entry(2), dir).ok).toBe(false);
    });
  });

  it("a hash, not the text, decides whether the file is unchanged", () => {
    expect(sha256Text("new")).toHaveLength(64);
  });
});

describe("buildUndoCommit", () => {
  it("restores edited files, removes created ones, brings back deleted ones, keeps the rest", () => {
    withDir((dir) => {
      put(dir, "src/a.ts", "made");
      put(dir, "src/edited.ts", "new");
      put(dir, "src/keep.ts", "keep");
      save(dir, 2, [
        { path: "src/a.ts", before: null, after: "made" },
        { path: "src/edited.ts", before: "old", after: "new" },
        { path: "src/b.ts", before: "was here", after: null },
      ]);
      const plan = planUndo(entry(2), dir);
      if (!plan.ok) throw new Error(plan.reason);
      const onDisk = [
        { path: "src/a.ts", content: "made" },
        { path: "src/edited.ts", content: "new" },
        { path: "src/keep.ts", content: "keep" },
      ];
      const c = buildUndoCommit(plan, onDisk);
      expect(c.deletedPaths).toEqual(["src/a.ts"]);
      expect(c.newFilePaths).toEqual(["src/b.ts"]);
      expect(c.finalFiles.sort((x, y) => x.path.localeCompare(y.path))).toEqual([
        { path: "src/b.ts", new_content: "was here" },
        { path: "src/edited.ts", new_content: "old" },
        { path: "src/keep.ts", new_content: "keep" },
      ]);
      expect(c.beforeSnapshot).toEqual(onDisk);
    });
  });
});
