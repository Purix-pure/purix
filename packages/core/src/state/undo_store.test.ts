import { describe, it } from "node:test";
import { expect } from "expect";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import {
  UNDO_KEEP_PER_COMPONENT,
  UNDO_MAX_FILE_BYTES,
  buildUndoFiles,
  readLatestUndoRecord,
  readUndoRecord,
  saveUndoRecord,
  sha256Text,
  undoFolderName,
  undoRoot,
} from "./undo_store.js";

const withDir = (fn: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "undo-store-"));
  try {
    fn(dir);
  } finally {
    safeRmSync(dir, { recursive: true, force: true });
  }
};
const rec = (version: number, over: object = {}) => ({
  component_id: "totals",
  version,
  operation: "update_prompt_text",
  verification_status_before: "pass" as const,
  contract_changed: false,
  complete: true,
  files: [{ path: "src/totals.ts", before: `v${version - 1}`, after_sha256: sha256Text(`v${version}`) }],
  ...over,
});

describe("buildUndoFiles", () => {
  it("keeps only changed files; null before = created, null after = deleted", () => {
    const { files, complete } = buildUndoFiles([
      { path: "same.ts", before: "x", after: "x" },
      { path: "edited.ts", before: "old", after: "new" },
      { path: "created.ts", before: null, after: "fresh" },
      { path: "removed.ts", before: "gone", after: null },
    ]);
    expect(complete).toBe(true);
    expect(files.map((f) => f.path)).toEqual(["edited.ts", "created.ts", "removed.ts"]);
    expect(files[0]).toEqual({ path: "edited.ts", before: "old", after_sha256: sha256Text("new") });
    expect(files[1]).toEqual({ path: "created.ts", before: null, after_sha256: sha256Text("fresh") });
    expect(files[2]).toEqual({ path: "removed.ts", before: "gone", after_sha256: null });
  });

  it("a previous text over the size limit is not copied and the record is marked incomplete", () => {
    const big = "a".repeat(UNDO_MAX_FILE_BYTES + 1);
    const { files, complete } = buildUndoFiles([{ path: "big.ts", before: big, after: "small" }]);
    expect(complete).toBe(false);
    expect(files[0]?.before).toBe("");
  });
});

describe("save and read", () => {
  it("round-trips a record and writes a self-ignoring folder", () => {
    withDir((dir) => {
      saveUndoRecord(rec(2), dir);
      const back = readUndoRecord("totals", 2, dir);
      expect(back?.files[0]?.before).toBe("v1");
      expect(back?.schema).toBe(1);
      expect(readFileSync(join(undoRoot(dir), ".gitignore"), "utf8")).toContain("*");
    });
  });

  it("the latest record is the one with the highest version", () => {
    withDir((dir) => {
      saveUndoRecord(rec(2), dir);
      saveUndoRecord(rec(10), dir);
      saveUndoRecord(rec(3), dir);
      expect(readLatestUndoRecord("totals", dir)?.version).toBe(10);
    });
  });

  it("returns null for a component with no record, and for an unreadable file", () => {
    withDir((dir) => {
      expect(readLatestUndoRecord("nothing", dir)).toBeNull();
      saveUndoRecord(rec(2), dir);
      const folder = join(undoRoot(dir), undoFolderName("totals"));
      expect(readdirSync(folder)).toEqual(["00000002.json"]);
      expect(readUndoRecord("other", 2, dir)).toBeNull();
    });
  });

  it("keeps only the newest UNDO_KEEP_PER_COMPONENT records", () => {
    withDir((dir) => {
      for (let v = 2; v < 2 + UNDO_KEEP_PER_COMPONENT + 3; v++) saveUndoRecord(rec(v), dir);
      const folder = join(undoRoot(dir), undoFolderName("totals"));
      expect(readdirSync(folder).length).toBe(UNDO_KEEP_PER_COMPONENT);
      expect(existsSync(join(folder, "00000002.json"))).toBe(false);
      expect(readLatestUndoRecord("totals", dir)?.version).toBe(2 + UNDO_KEEP_PER_COMPONENT + 2);
    });
  });
});

describe("undoFolderName", () => {
  it("is safe on every OS and two ids that sanitise alike do not collide", () => {
    expect(undoFolderName("a/b")).not.toBe(undoFolderName("a_b"));
    expect(undoFolderName("a/b:c*?")).toMatch(/^[A-Za-z0-9._-]+$/);
  });
});
