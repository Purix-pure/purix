// src/verify/compile_secret_marker.test.ts
//
// Session A (secrets). A model reply is scrubbed of known secret formats before the patch compiler sees it (llm/classify.ts), so a
// key the model wrote arrives as "[REDACTED:<format>]". Before this guard the change went on to verification and was only held for a
// person. Every model-edit path ends in compilePatch (the direct change, MCP, change sets, and the repair loops through applyEdits),
// so the refusal is made there. Corpus case: benchmark/corpus/tasks/bad-hardcoded-secret.
import { describe, it } from "node:test";
import { expect } from "expect";
import { compilePatch, applyEdits } from "./compile";
import { findIntroducedRedactionMarkers } from "./secret_marker_guard";
import type { ChangeVerdict, ChangeEdit } from "../llm/classify";

const FILES = [{ path: "apikey.ts", content: 'export function apiKey() {\n  return process.env.SERVICE_API_KEY;\n}\n' }];

function verdict(edits: ChangeEdit[]): ChangeVerdict {
  return { operation: "modify_code", confidence: 0.95, contract_changing: false, suspicious_injected_instruction: false, edits } as ChangeVerdict;
}

describe("a redaction marker the edit introduces is refused as a hardcoded secret", () => {
  it("refuses the known corpus case: the key arrives as a marker", () => {
    const r = compilePatch(verdict([{ path: "apikey.ts", kind: "prompt_text", old_text: "process.env.SERVICE_API_KEY", new_text: '"[REDACTED:AWS Access Key]"' }]), FILES);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toContain("Hardcoded Secret");
      expect(r.reason).toContain("apikey.ts");
      expect(r.reason).toContain("AWS Access Key");
      expect(r.reason).toMatch(/Nothing was changed/);
    }
  });

  it("refuses on the repair-loop path (applyEdits) too", () => {
    const r = applyEdits([{ path: "apikey.ts", kind: "prompt_text", old_text: "process.env.SERVICE_API_KEY", new_text: '"[REDACTED:high-entropy]"' }], FILES);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("Hardcoded Secret");
  });

  it("never puts a secret value in the reason", () => {
    const r = compilePatch(verdict([{ path: "apikey.ts", kind: "prompt_text", old_text: "process.env.SERVICE_API_KEY", new_text: '"[REDACTED:AWS Access Key]"' }]), FILES);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).not.toMatch(/AKIA/);
  });

  it("allows a normal edit", () => {
    const r = compilePatch(verdict([{ path: "apikey.ts", kind: "prompt_text", old_text: "process.env.SERVICE_API_KEY", new_text: "process.env.SERVICE_KEY" }]), FILES);
    expect(r.ok).toBe(true);
  });

  it("allows an edit in a file that already held the same marker (nothing is added)", () => {
    const files = [{ path: "redact.ts", content: 'const m = "[REDACTED:token]";\nconst x = 1;\n' }];
    const r = compilePatch(verdict([{ path: "redact.ts", kind: "prompt_text", old_text: "const x = 1;", new_text: "const x = 2;" }]), files);
    expect(r.ok).toBe(true);
  });

  it("refuses when an edit adds one more marker to a file that already had one", () => {
    const files = [{ path: "redact.ts", content: 'const m = "[REDACTED:token]";\nconst x = 1;\n' }];
    const r = compilePatch(verdict([{ path: "redact.ts", kind: "prompt_text", old_text: "const x = 1;", new_text: 'const x = "[REDACTED:token]";' }]), files);
    expect(r.ok).toBe(false);
  });
});

describe("findIntroducedRedactionMarkers", () => {
  it("returns format names added, never more than were added", () => {
    expect(findIntroducedRedactionMarkers("a", "a [REDACTED:x] [REDACTED:x] [REDACTED:y]")).toEqual({ x: 2, y: 1 });
    expect(findIntroducedRedactionMarkers("[REDACTED:x]", "[REDACTED:x]")).toEqual({});
    expect(findIntroducedRedactionMarkers("[REDACTED:x] [REDACTED:x]", "[REDACTED:x]")).toEqual({});
  });
  it("ignores text that is not a marker", () => {
    expect(findIntroducedRedactionMarkers("a", "[REDACTED] [REDACTED: ] REDACTED:x")).toEqual({});
  });
});
