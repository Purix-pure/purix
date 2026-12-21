// src/entrypoints/scaffold_secret_marker.test.ts
//
// Session A (secrets). A new component whose model-written file carries a "[REDACTED:<format>]" marker tried to write a credential
// (the reply is scrubbed before it is read). writeScaffold refuses and writes nothing.
import { describe, it, beforeEach, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeScaffold } from "./scaffold";
import type { TopologyPlan } from "../manifest/schema";
import { safeRmSync } from "../platform/fs_retry.js";

describe("writeScaffold refuses a plan that writes a credential", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "purix-scaffold-marker-")); });
  afterEach(() => { safeRmSync(dir); });

  it("throws a Hardcoded Secret error and writes nothing", async () => {
    const plan: TopologyPlan = {
      component_id: "weather",
      component_type: "module",
      files: [
        { path: "ok.ts", purpose: "fine", starter_content: "export const a = 1;\n" },
        { path: "client.ts", purpose: "client", starter_content: 'export const key = "[REDACTED:AWS Access Key]";\n' },
      ],
      depends_on: [],
    };
    await expect(writeScaffold(plan, dir)).rejects.toThrow(/Hardcoded Secret.*client\.ts \(AWS Access Key\)/s);
    expect(existsSync(join(dir, "ok.ts"))).toBe(false);
    expect(existsSync(join(dir, "client.ts"))).toBe(false);
  });
});
