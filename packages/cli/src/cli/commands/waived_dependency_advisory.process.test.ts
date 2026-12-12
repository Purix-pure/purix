// R10-Z task 1: a `security:` waiver for a dependency advisory, in a real process (child CLI, throwaway git project, fake model over HTTP).
// X2 covered security:scan-limit. This covers `security:known-vulnerability`, which needs a dependency change with PURIX_DEP_LOOKUP on, a package
// registry and an OSV answer. Both are served by a local fake. The lookup talks to https://registry.npmjs.org and https://api.osv.dev (fixed hosts,
// and https only), so the child gets a preload (NODE_OPTIONS --import) that rewrites those two hosts to the local fake server beneath netFetch.
// What is fake: the model, the registry and the OSV answer. Everything else is the real CLI. Linux only.
// What it checks (the three things of waived_change.process.test.ts): the advisory is shown as waived only with the waiver, exactly one SecurityGate audit
// record exists, and an expired waiver changes nothing. Finding: a diff that touches package.json always needs a person (no related test here, and the floor:
// TrustGate reason "**/package.json", which no waiver can lift), and a Medium advisory never blocks. So "it lands only with the waiver" cannot hold for a
// dependency change. What the waiver changes is what the person is shown and what the audit chain holds, and that is what these tests pin. A person approves
// in every run (stdin answers: register the sole approver, apply).
// Door: `purix ingest <component> <diff>` with a diff that adds a manifest. A modify step cannot reach a manifest (only indexed TypeScript and Python files
// are governed), and the change-set and create paths do not run the dependency lookup at all (finding, see the handoff), so ingest is the door where the lookup can act.
import { createServer, type Server } from "node:http";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { after, before, beforeEach, afterEach, describe, test } from "node:test";
import { expect } from "expect";
import { safeRmSync } from "@purix/core/platform/fs_retry";
import { makeProject, type FakeModel, type Project } from "./lifecycle_harness.test.js";

const MANIFEST = "extras/package.json";
const MANIFEST_BODY = JSON.stringify({ name: "extras", version: "1.0.0", dependencies: { "left-pad": "1.3.0" } });
const DIFF = ["diff --git a/extras/package.json b/extras/package.json", "new file mode 100644", "--- /dev/null", "+++ b/extras/package.json", "@@ -0,0 +1,1 @@", `+${MANIFEST_BODY}`, ""].join("\n");
const ADVISORY = "GHSA-test-0001-aaaa"; // what the fake OSV answers; the doors show the category, not the id

interface Fake { url: string; registryHits: string[]; osvHits: number; close(): Promise<void> }

async function startModel(): Promise<FakeModel> {
  const calls: string[] = [];
  const reply = (o: unknown) => JSON.stringify({ choices: [{ message: { content: JSON.stringify(o) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } });
  const server: Server = createServer((req, res) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (/operation/.test(text) && /suspicious_injected_instruction/.test(text)) res.end(reply({ operation: "modify_code", contract_changing: false, confidence: 0.97, reasoning: "adds one dependency manifest", suspicious_injected_instruction: false }));
      else { calls.push("unexpected"); res.statusCode = 500; res.end("{}"); }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, calls, close: () => new Promise<void>((r) => server.close(() => r())) };
}

/** A fake npm registry (GET /<name>) and a fake OSV (POST /v1/querybatch): every queried pair has one Medium-class advisory. */
async function startFakeLookup(): Promise<Fake> {
  const fake = { registryHits: [] as string[], osvHits: 0 } as Fake;
  const server: Server = createServer((req, res) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.method === "POST" && req.url === "/v1/querybatch") {
        fake.osvHits++;
        const n = (JSON.parse(text) as { queries: unknown[] }).queries.length;
        res.end(JSON.stringify({ results: Array.from({ length: n }, () => ({ vulns: [{ id: ADVISORY }] })) }));
      } else if (req.method === "GET") {
        fake.registryHits.push(req.url ?? "");
        res.end(JSON.stringify({ name: "left-pad", time: { created: "2014-01-01T00:00:00.000Z" } }));
      } else { res.statusCode = 404; res.end("{}"); }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  Object.assign(fake, { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => new Promise<void>((r) => server.close(() => r())) });
  return fake;
}

const PRELOAD = `const base = process.env.FAKE_LOOKUP_URL;
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const u = new URL(raw);
  if (base && (u.host === "api.osv.dev" || u.host === "registry.npmjs.org")) return real(base + u.pathname + u.search, init);
  return real(input, init);
};
`;

const ISOLATED = spawnSync("bwrap", ["--ro-bind", "/", "/", "--unshare-net", "true"], { stdio: "ignore" }).status === 0;
const day = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const waiverFile = (rules: string[], live: boolean): string =>
  JSON.stringify({ schema: 1, waivers: rules.map((rule, i) => ({ id: `w${i}`, rule, reason: "accepted after review", owner: "ana", ...(live ? { created: day(-5), expires: day(30) } : { created: day(-60), expires: day(-10) }) })) });

function waiverUses(p: Project): { gate: string; rule: string }[] {
  const db = new DatabaseSync(join(p.dir, ".git", "purix-state", "manifest.db"), { readOnly: true });
  try {
    return (db.prepare("SELECT payload FROM audit_chain ORDER BY id ASC").all() as { payload: string }[])
      .map((r) => { try { return JSON.parse(r.payload) as { kind?: string; gate: string; rule: string }; } catch { return {} as { kind?: string; gate: string; rule: string }; } })
      .filter((x) => x.kind === "waiver_use");
  } catch { return []; } finally { db.close(); }
}

const landed = (p: Project): string => (existsSync(join(p.dir, MANIFEST)) ? readFileSync(join(p.dir, MANIFEST), "utf8") : "");
const ASK_NO = { AUTO_CONFIRM: "" };

// Same skip as waived_change.process.test.ts: the harness links tsx, which does not resolve inside a real bubblewrap.
{
  describe(`ingest: security:known-vulnerability waiver on a dependency advisory (real process, fake model, fake registry and OSV)`, { skip: ISOLATED ? "harness: symlinked tsx does not resolve inside a real bwrap" : false }, () => {
    let model: FakeModel; let fake: Fake; let p: Project; let scratch: string; let preload: string;
    const go = () => {
      const env = { ...ASK_NO, PURIX_DEP_LOOKUP: "all", FAKE_LOOKUP_URL: fake.url, NODE_OPTIONS: `--import ${pathToFileURL(preload).href}` };
      writeFileSync(join(p.dir, "extras.diff"), DIFF);
      return p.run(["ingest", "greet", "extras.diff", "--agent", "human"], env, p.dir, "y\ny\n"); // register the sole approver; apply the diff
    };
    before(async () => {
      model = await startModel();
      scratch = mkdtempSync(join(tmpdir(), "purix-deplookup-"));
      preload = join(scratch, "preload.mjs");
      writeFileSync(preload, PRELOAD);
    });
    after(async () => { await model.close(); safeRmSync(scratch); });
    beforeEach(async () => { fake = await startFakeLookup(); p = await makeProject(model, { withTest: true }); });
    afterEach(async () => { p.cleanup(); await fake.close(); });

    test("no waiver: the lookup runs, the person approves, the advisory is reported open after landing, and no record exists", async () => {
      const r = await go();
      expect(fake.osvHits).toBeGreaterThan(0);
      expect(fake.registryHits.length).toBeGreaterThan(0);
      expect(r.out).toMatch(/known vulnerabilities/);
      expect(r.out).not.toContain("waived by ana");
      expect(waiverUses(p)).toEqual([]);
    });
    test("live waiver: the advisory is shown as waived, a person still approves, one SecurityGate record exists", async () => {
      writeFileSync(join(p.dir, "purix.waivers.json"), waiverFile(["security:known-vulnerability"], true));
      const r = await go();
      expect({ status: r.status, out: r.out }).toMatchObject({ status: 0 });
      expect(fake.osvHits).toBeGreaterThan(0);
      expect(landed(p)).toContain("left-pad");
      expect(r.out).toContain("waived by ana");
      expect(waiverUses(p).filter((x) => x.gate === "SecurityGate").map((x) => x.rule)).toEqual(["security:known-vulnerability"]);
      expect(waiverUses(p).filter((x) => x.gate !== "SecurityGate")).toEqual([]);
    });
    test("F2: an open advisory is shown before the person is asked to apply the diff", async () => {
      const r = await go();
      const advisory = r.out.search(/known vulnerabilities/);
      const prompt = r.out.search(/Apply this ingested diff/);
      expect({ advisory: advisory > -1, prompt: prompt > -1, advisoryFirst: advisory > -1 && prompt > -1 && advisory < prompt }).toEqual({ advisory: true, prompt: true, advisoryFirst: true });
    });
    test("F3: an expired waiver is reported as ended, and the finding counts again", async () => {
      writeFileSync(join(p.dir, "purix.waivers.json"), waiverFile(["security:known-vulnerability"], false));
      const r = await go();
      expect(r.out).toMatch(/waiver w0 for security:known-vulnerability ended \d{4}-\d{2}-\d{2} and is no longer honoured/);
    });
    test("no waiver file: nothing is said about an ended waiver", async () => {
      const r = await go();
      expect(r.out).not.toMatch(/no longer honoured/);
    });
    test("an expired waiver changes nothing: the advisory stays open and nothing is recorded", async () => {
      writeFileSync(join(p.dir, "purix.waivers.json"), waiverFile(["security:known-vulnerability"], false));
      const r = await go();
      expect(r.out).toMatch(/known vulnerabilities/);
      expect(r.out).not.toContain("waived by ana");
      expect(waiverUses(p)).toEqual([]);
    });
  });
}
