// src/entrypoints/agent_edit.test.ts
//
// C1: the one input of an agent's own edit, its path checks, and what the gate is told when no model rated the edit.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRmSync } from "../platform/fs_retry.js";
import { checkAgentEditPath, resolveAgentEdit, cleanAgentName, isEditPath, UNCLASSIFIED_EDIT, AGENT_EDIT_LIMITS } from "./agent_edit";
import { evaluateTrustGate } from "../gates/trustgate";

describe("checkAgentEditPath", () => {
  it("accepts plain project-relative paths and normalises separators", () => {
    expect(checkAgentEditPath("src/a.ts")).toEqual({ ok: true, path: "src/a.ts" });
    expect(checkAgentEditPath("./src\\b.ts")).toEqual({ ok: true, path: "src/b.ts" });
    expect(checkAgentEditPath(".github/workflows/ci.yml")).toEqual({ ok: true, path: ".github/workflows/ci.yml" });
    expect(checkAgentEditPath(".gitignore")).toEqual({ ok: true, path: ".gitignore" });
  });
  it("rejects everything that is not one", () => {
    for (const bad of ["", "  ", "../x", "a/../../x", "a\\..\\..\\x", "/etc/passwd", "\\\\server\\share\\x", "C:\\x", "c:/x", "a\0b", ".git/config", "a/.git/hooks/x", ".purix/m.json", "x".repeat(2000), 5, null, undefined]) {
      expect(checkAgentEditPath(bad as unknown).ok).toBe(false);
    }
  });
});

describe("resolveAgentEdit", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "purix-agent-edit-core-")); writeFileSync(join(dir, "a.ts"), "export const a = 1;\n"); });
  afterEach(() => safeRmSync(dir));

  it("turns files into added/modified changes and names the agent", async () => {
    const r = await resolveAgentEdit({ agent: "  test-agent ", files: [{ path: "a.ts", content: "export const a = 2;\n" }, { path: "n/b.ts", content: "x\n" }] }, dir);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.files.map((f) => [f.path, f.status])).toEqual([["a.ts", "modified"], ["n/b.ts", "added"]]);
    expect(r.provenance).toEqual({ source_type: "external_diff", source_agent: "test-agent" });
  });
  it("skips an unchanged file and refuses an edit that changes nothing", async () => {
    const r = await resolveAgentEdit({ agent: null, files: [{ path: "a.ts", content: "export const a = 1;\n" }] }, dir);
    expect(r.ok).toBe(false);
  });
  it("refuses: both or neither of diff and files, duplicates, NUL, too many files, an empty diff, a bad path", async () => {
    const f = [{ path: "a.ts", content: "x\n" }];
    const cases: Parameters<typeof resolveAgentEdit>[0][] = [
      { agent: null }, { agent: null, diff: "x", files: f }, { agent: null, files: [] },
      { agent: null, files: [...f, ...f] }, { agent: null, files: [{ path: "a.ts", content: "a\0b" }] },
      { agent: null, files: Array.from({ length: AGENT_EDIT_LIMITS.files + 1 }, (_, i) => ({ path: `f${i}.ts`, content: "x" })) },
      { agent: null, diff: "   " }, { agent: null, files: [{ path: "../o.ts", content: "x" }] },
    ];
    for (const c of cases) expect((await resolveAgentEdit(c, dir)).ok).toBe(false);
  });
});

describe("helpers and the gate", () => {
  it("cleanAgentName / isEditPath", () => {
    expect(cleanAgentName("  a\nb  ")).toBe("a b");
    expect(cleanAgentName("   ")).toBeNull();
    expect(cleanAgentName(7)).toBeNull();
    expect(isEditPath("agent_edit")).toBe(true);
    expect(isEditPath("purix_model")).toBe(true);
    expect(isEditPath("other")).toBe(false);
  });
  it("an unclassified edit is always confirmed by a person, with a true reason, and ranks below the safety reasons", () => {
    const d = evaluateTrustGate({ ...UNCLASSIFIED_EDIT, hasCoverage: true, testIntegrity: { flagged: false } });
    expect(d.action).toBe("human_confirm");
    expect(d.reason).toContain("no model rated this edit");
    const inj = evaluateTrustGate({ ...UNCLASSIFIED_EDIT, hasCoverage: true, testIntegrity: { flagged: false }, injectionSuspected: true });
    expect(inj.reason).not.toContain("no model rated");
  });
  it("a rated edit is unchanged by the new field", () => {
    expect(evaluateTrustGate({ confidence: 0.9, contractChanging: false, hasCoverage: true, testIntegrity: { flagged: false } }).action).toBe("auto_commit");
  });
});
