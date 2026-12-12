// A9-1 follow-up. A source-level guard, not a behaviour test: it fails if a TrustGate decision in the MCP server is made without the
// shared floor step and the decision log. (An end-to-end MCP ingest run against a floor path was NOT done; see the handoff.)
import { describe, test } from "node:test";
import { expect } from "expect";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("MCP server trust gate wiring", () => {
  const src = readFileSync(join(import.meta.dirname, "server.ts"), "utf-8");
  // R8-X (S6.10) moved the trust decision, the audited waivers and the deterministic floor into one call, `decideTrust`
  // (core/src/gates/waiver_wiring.ts). The guard now says: a door decides only through `decideTrust`, never through a bare
  // evaluateTrustGate or a separate floor call, and every decision is followed by the decision log. The third test below pins
  // that `decideTrust` itself still applies the floor.
  test("every trust decision goes through decideTrust and is followed by recordTrustGateDecision", () => {
    const gates = src.match(/decideTrust\(/g)?.length ?? 0;
    expect(gates).toBe(1); // the diff path. The instruction path moved into core/entrypoints/modify_pipeline.ts (S1.1/S1.2); see the next test.
    expect(src.match(/evaluateTrustGate\(/g)?.length ?? 0).toBe(0);
    expect(src.match(/applyDeterministicFloor\(/g)?.length ?? 0).toBe(0);
    expect(src.match(/recordTrustGateDecision\(/g)?.length).toBe(gates);
  });
  test("the instruction path's gate lives in the shared pipeline, through decideTrust and followed by the decision log", () => {
    const pipeline = readFileSync(join(import.meta.dirname, "..", "..", "core", "src", "entrypoints", "modify_pipeline.ts"), "utf-8");
    expect(pipeline.match(/decideTrust\(/g)?.length).toBe(1);
    expect(pipeline.match(/evaluateTrustGate\(/g)?.length ?? 0).toBe(0);
    expect(pipeline.match(/recordTrustGateDecision\(/g)?.length).toBe(1);
    expect(src).toMatch(/runModifyPipeline\(/);
  });
  test("decideTrust itself applies the deterministic floor, with and without a waiver", () => {
    const wiring = readFileSync(join(import.meta.dirname, "..", "..", "core", "src", "gates", "waiver_wiring.ts"), "utf-8");
    const waivers = readFileSync(join(import.meta.dirname, "..", "..", "core", "src", "gates", "trust_waivers.ts"), "utf-8");
    expect(waivers).toMatch(/applyDeterministicFloor\(/); // the floor inside applyTrustWaivers
    expect(wiring).toMatch(/applyDeterministicFloor\(evaluateTrustGate\(input\), paths, baseDir\)/); // the path with the waiver dropped
  });
  test("no inline copy of the floor remains", () => {
    expect(src).not.toMatch(/checkDeterministicOverrideFloor\(/);
  });
});
