// F1 (R10-Z): the dependency lookup did not run for a create or a change set, so a dependency advisory read "not checked" there. The security
// gate is synchronous and reads a cache that `prefetchDependencyLookup` fills, so each door has to await the prefetch just before it verifies.
// This pins the create helper by behaviour (a stubbed fetch sees the OSV request) and the change-set door by source order, because a change set
// cannot carry a manifest through the faked pipeline in a unit test. The real-process version for ingest is waived_dependency_advisory.process.test.ts.
import { describe, test, afterEach } from "node:test";
import { expect } from "expect";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prefetchLookupForPlan } from "./create_verify.js";
import { safeRmSync } from "../platform/fs_retry.js";
import type { TopologyPlan } from "../manifest/schema.js";

const realFetch = globalThis.fetch;
const realMode = process.env["PURIX_DEP_LOOKUP"];

describe("prefetchLookupForPlan (create door)", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
    if (realMode === undefined) delete process.env["PURIX_DEP_LOOKUP"]; else process.env["PURIX_DEP_LOOKUP"] = realMode;
  });

  test("with the lookup on, a manifest in the plan reaches OSV", async () => {
    const dir = mkdtempSync(join(tmpdir(), "purix-lookupwire-"));
    const hosts: string[] = [];
    process.env["PURIX_DEP_LOOKUP"] = "all";
    globalThis.fetch = (async (input: string | URL | Request) => {
      const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      hosts.push(u.host);
      const body = u.host === "api.osv.dev" ? { results: [{}] } : { name: "left-pad", time: { created: "2014-01-01T00:00:00.000Z" } };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    try {
      const plan = { component_id: "extras", files: [{ path: "package.json", starter_content: JSON.stringify({ name: "x", version: "1.0.0", dependencies: { "left-pad": "1.3.0" } }) }] } as unknown as TopologyPlan;
      const before = process.cwd();
      process.chdir(dir);
      try { await prefetchLookupForPlan(plan, dir); } finally { process.chdir(before); }
      expect(hosts).toContain("api.osv.dev");
    } finally { safeRmSync(dir); }
  });

  test("with the lookup off nothing is requested", async () => {
    delete process.env["PURIX_DEP_LOOKUP"];
    let calls = 0;
    globalThis.fetch = (async () => { calls++; return new Response("{}"); }) as typeof fetch;
    const dir = mkdtempSync(join(tmpdir(), "purix-lookupwire-"));
    try {
      const plan = { component_id: "extras", files: [{ path: "package.json", starter_content: JSON.stringify({ dependencies: { "left-pad": "1.3.0" } }) }] } as unknown as TopologyPlan;
      await prefetchLookupForPlan(plan, dir);
      expect(calls).toBe(0);
    } finally { safeRmSync(dir); }
  });
});

describe("the change-set door and both create callers", () => {
  const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), "utf8");
  test("change_set.ts awaits the prefetch before it verifies the set", () => {
    const src = read("./change_set.ts");
    const a = src.indexOf("await prefetchDependencyLookup(");
    const b = src.indexOf("verifyChangeSetOnce(applied.steps");
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
  });
  test("the CLI and the MCP server await prefetchLookupForPlan before verifyNewComponent", () => {
    for (const rel of ["../../../cli/src/cli/commands/lifecycle.ts", "../../../mcp-server/src/server.ts"]) {
      const src = read(rel);
      const a = src.indexOf("await prefetchLookupForPlan(");
      const b = src.indexOf("verifyNewComponent(plan");
      expect({ rel, found: a > -1, before: b > a }).toEqual({ rel, found: true, before: true });
    }
  });
});
