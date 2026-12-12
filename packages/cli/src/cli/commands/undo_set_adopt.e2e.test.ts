// R6-N1b / S5.11 end to end: the REAL `purix undo <change set id>` (a child process) on a set that modified a component and adopted a file.
// The set is landed in the test with the same landing function the change-set door uses; what is real is everything the person runs.
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeModel, makeProject, ORIGINAL_BODY, type FakeModel, type Project } from "./lifecycle_harness.test.js";

const SET = "chg-e2eadopt001";

describe("purix undo <change set id> on a set that adopted a file", () => {
  let model: FakeModel;
  let p: Project;
  before(async () => {
    model = await startFakeModel();
  });
  after(async () => {
    await model.close();
  });
  beforeEach(async () => {
    p = await makeProject(model);
    writeFileSync(join(p.dir, "legacy.ts"), "export const legacy = 0;\n");
    // Land one set (modify greet + adopt legacy.ts) in this process, in the project, then let go of the store and the lock.
    const cwd = process.cwd();
    process.chdir(p.dir);
    try {
      const [{ listManifest, readManifest, closeDb }, { acquireRepoLock, releaseRepoLock }, { buildAdoptedEntry }, { landVerifiedChangeSet }] = await Promise.all([
        import("@purix/core/manifest/store"),
        import("@purix/core/state/repo_lock"),
        import("@purix/core/manifest/adopt"),
        import("@purix/core/manifest/commit_change_set_items"),
      ]);
      acquireRepoLock(p.dir);
      const before = p.greet();
      const after = before.replace(ORIGINAL_BODY, 'return "changed " + name;');
      const set = {
        changeSetId: SET,
        landing: [
          { kind: "modify", stepId: "m", params: { componentId: "greet", entry: readManifest("greet")!, beforeSnapshot: [{ path: "greet.ts", content: before }], finalFiles: [{ path: "greet.ts", new_content: after }], operation: "update_prompt_text", patchRef: "v2-set", contractChanged: false, provenance: { source_type: "instruction", source_agent: "e2e" }, targetDir: p.dir, reRunCommandHint: "x" } },
          { kind: "adopt", stepId: "a", adopted: buildAdoptedEntry({ file: "legacy.ts", manifest: listManifest(), baseDir: p.dir }) },
        ],
      };
      const r = await landVerifiedChangeSet(set as never, { targetDir: p.dir });
      expect(r.ok).toBe(true);
      releaseRepoLock(p.dir);
      closeDb();
    } finally {
      process.chdir(cwd);
    }
  });
  afterEach(() => p.cleanup());

  it("--dry-run says what would happen and changes nothing", async () => {
    const r = await p.run(["undo", SET, "--dry-run"]);
    expect(r.status).toBe(0);
    expect(r.out).toMatch(/Undo change set chg-e2eadopt001: 2 step\(s\)/);
    expect(r.out).toMatch(/"legacy" was adopted by this set: it will be untracked.*No file is touched/);
    expect(r.out).toMatch(/Dry run: nothing written/);
    expect(p.greet()).toContain("changed ");
    const status = await p.run(["status"]);
    expect(status.out).toMatch(/legacy/);
  });

  it("restores the modified file, untracks the adopted one, leaves its file alone, and the undo is itself a recorded set", async () => {
    const r = await p.run(["undo", SET]);
    expect(r.out).toMatch(/✅ Change set chg-e2eadopt001 is undone: "greet" v3, "legacy" untracked \(recorded as change set /);
    expect(r.status).toBe(0);
    expect(p.greet()).toContain(ORIGINAL_BODY);
    expect(readFileSync(join(p.dir, "legacy.ts"), "utf8")).toBe("export const legacy = 0;\n");
    const status = await p.run(["status"]);
    expect(status.out).not.toMatch(/legacy/);
    // Undoing the undo is refused in plain words, because it untracked something.
    const idLine = /recorded as change set (chg-[A-Za-z0-9._-]+)\)/.exec(r.out);
    expect(idLine).not.toBeNull();
    const again = await p.run(["undo", idLine![1]!]);
    expect(again.status).toBe(1);
    expect(again.out).toMatch(/itself an undo.*"legacy".*purix adopt/s);
  });
});
