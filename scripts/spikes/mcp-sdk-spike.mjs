// WP-4.0 spike client. Throwaway: kept in scripts/spikes/, not shipped, not run by CI.
//
// What it does: starts the BUILT Purix MCP server (`node packages/cli/dist/cli.js mcp-serve`) as a child process in an
// empty temp project with a temp HOME, then asks it four questions over stdio and prints the answers as one JSON document.
// No model is called: it lists tools and calls two read-only tools that never reach a provider.
//
//   A. What does the server say when a client opens the way the 2026-07-28 revision does (no `initialize`,
//      `_meta["io.modelcontextprotocol/protocolVersion"]` on the request, and a `server/discover` call)?
//   B. What does it negotiate when a client offers 2026-07-28 in `initialize`, and when it offers 2025-11-25?
//   C. What does `tools/list` carry: outputSchema, ttlMs, cacheScope, resultType, _meta?
//   D. What does a `tools/call` result carry: structuredContent, resultType?
//
// Usage (from the repo root, after the packages are built):  node scripts/spikes/mcp-sdk-spike.mjs
// Frames are raw newline-delimited JSON-RPC, so the answers come from the wire and not from a client library's view of it.

import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cliEntry = join(repoRoot, "packages", "cli", "dist", "cli.js");
if (!existsSync(cliEntry)) {
  console.error(`Build first: ${cliEntry} is missing (pnpm -r build, or tsc -p tsconfig.build.json in core, mcp-server, cli).`);
  process.exit(2);
}

const project = mkdtempSync(join(tmpdir(), "purix-spike-project-"));
const home = mkdtempSync(join(tmpdir(), "purix-spike-home-"));
const child = spawn("node", [cliEntry, "mcp-serve"], {
  cwd: project,
  env: { ...process.env, HOME: home, USERPROFILE: home, PURIX_MCP_AGENT_ID: "spike-wp-4-0" },
  stdio: ["pipe", "pipe", "pipe"],
});

let stderrText = "";
child.stderr.on("data", (d) => { stderrText += d.toString(); });

const pending = new Map();
const stray = [];
createInterface({ input: child.stdout }).on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { stray.push(line.slice(0, 200)); return; }
  if (msg.id !== undefined && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  else stray.push(msg);
});

let nextId = 1;
function rpc(method, params, timeoutMs = 15000) {
  const id = nextId++;
  const frame = { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) };
  return new Promise((resolve) => {
    const t = setTimeout(() => { pending.delete(id); resolve({ timeout: true, method }); }, timeoutMs);
    pending.set(id, (m) => { clearTimeout(t); resolve(m); });
    child.stdin.write(JSON.stringify(frame) + "\n");
  });
}
const notify = (method, params) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, ...(params ? { params } : {}) }) + "\n");

const keys = (o) => (o && typeof o === "object" ? Object.keys(o).sort() : null);
const MODERN_META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "wp-4-0-spike", version: "0" },
};

const out = { spikeRanAt: new Date().toISOString(), node: process.version };

// A. Modern-style opening, before any `initialize`.
out.A_modern_opening = {
  server_discover: await rpc("server/discover", { _meta: MODERN_META }),
  tools_list_with_modern_meta_no_initialize: await rpc("tools/list", { _meta: MODERN_META }),
};

// B. Legacy handshake, offering the new revision first and then the current one. Separate offers on one connection are
//    allowed to differ; the first answer is the one that matters.
const initOffer2026 = await rpc("initialize", {
  protocolVersion: "2026-07-28",
  capabilities: {},
  clientInfo: { name: "wp-4-0-spike", version: "0" },
});
out.B_initialize_offering_2026_07_28 = {
  protocolVersion: initOffer2026.result?.protocolVersion ?? null,
  capabilities: initOffer2026.result?.capabilities ?? null,
  serverInfo: initOffer2026.result?.serverInfo ?? null,
  instructionsChars: initOffer2026.result?.instructions?.length ?? null,
  resultKeys: keys(initOffer2026.result),
  error: initOffer2026.error ?? null,
};
const initOffer2025 = await rpc("initialize", {
  protocolVersion: "2025-11-25",
  capabilities: { elicitation: { form: {} } },
  clientInfo: { name: "wp-4-0-spike", version: "0" },
});
out.B_initialize_offering_2025_11_25 = {
  protocolVersion: initOffer2025.result?.protocolVersion ?? null,
  error: initOffer2025.error ?? null,
};
notify("notifications/initialized");

// C. tools/list after a normal handshake.
const list = await rpc("tools/list", {});
const tools = list.result?.tools ?? [];
out.C_tools_list = {
  resultKeys: keys(list.result),
  metaKeys: keys(list.result?._meta),
  toolCount: tools.length,
  toolNames: tools.map((t) => t.name).sort(),
  toolsWithOutputSchema: tools.filter((t) => t.outputSchema).map((t) => t.name),
  toolKeysUnion: [...new Set(tools.flatMap((t) => Object.keys(t)))].sort(),
  hasTtlMs: list.result ? "ttlMs" in list.result : null,
  hasCacheScope: list.result ? "cacheScope" in list.result : null,
  hasResultType: list.result ? "resultType" in list.result : null,
  sortedByName: JSON.stringify(tools.map((t) => t.name)) === JSON.stringify(tools.map((t) => t.name).sort()),
  listedByteIdentityAcrossTwoCalls: null,
};
const list2 = await rpc("tools/list", {});
out.C_tools_list.listedByteIdentityAcrossTwoCalls = JSON.stringify(list.result) === JSON.stringify(list2.result);

// D. Two read-only calls (no provider contact).
async function call(name, args) {
  if (!tools.some((t) => t.name === name)) return { skipped: `${name} not listed` };
  const r = await rpc("tools/call", { name, arguments: args }, 60000);
  return {
    resultKeys: keys(r.result),
    isError: r.result?.isError ?? null,
    structuredContent: r.result?.structuredContent ?? null,
    hasResultType: r.result ? "resultType" in r.result : null,
    contentTypes: (r.result?.content ?? []).map((c) => c.type),
    error: r.error ?? null,
    timeout: r.timeout ?? false,
  };
}
out.D_tools_call = {
  purix_status: await call("purix_status", {}),
  purix_audit_verify: await call("purix_audit_verify", {}),
};

out.stderrFirstLine = stderrText.split("\n")[0] ?? "";
out.strayFramesOnStdout = stray.length;

child.stdin.end();
await new Promise((r) => { child.on("exit", r); setTimeout(r, 3000); });
child.kill();
rmSync(project, { recursive: true, force: true });
rmSync(home, { recursive: true, force: true });
console.log(JSON.stringify(out, null, 2));
