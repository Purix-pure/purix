// WP-4.0 spike, second probe. Throwaway: kept in scripts/spikes/, not shipped, not run by CI, and NOT a repo dependency.
//
// Question it answers: what does a client built on the v2 TypeScript SDK (@modelcontextprotocol/client 2.4.0) do when it
// connects to the CURRENT Purix server (SDK 1.32.1)? That is what happens to users when their agent upgrades its client.
// Three connections, one per `versionNegotiation` mode. No model is called.
//
// Setup (outside the repo, so package.json and the lockfile stay untouched):
//   mkdir /some/scratch && cd /some/scratch && npm init -y && npm install @modelcontextprotocol/client@2.4.0
//   SPIKE_V2_DIR=/some/scratch node scripts/spikes/mcp-sdk-spike-v2-client.mjs
// Run it from the repo root after the packages are built (see mcp-sdk-spike.mjs).

import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = process.env.SPIKE_V2_DIR;
if (!dir) { console.error("Set SPIKE_V2_DIR to a folder where @modelcontextprotocol/client@2.4.0 is installed."); process.exit(2); }
const pkg = join(dir, "node_modules", "@modelcontextprotocol", "client", "dist");
const { Client } = await import(pathToFileURL(join(pkg, "index.mjs")).href);
const { StdioClientTransport } = await import(pathToFileURL(join(pkg, "stdio.mjs")).href);

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cliEntry = join(repoRoot, "packages", "cli", "dist", "cli.js");
if (!existsSync(cliEntry)) { console.error(`Build first: ${cliEntry} is missing.`); process.exit(2); }

// `versionNegotiation` is `{ mode, probe? }` (client dist/client-*.d.mts, interface VersionNegotiationOptions), so a mode is
// passed as `{ mode: "auto" }` or `{ mode: { pin: "2026-07-28" } }`. The mode on its own is not a valid value.
async function attempt(label, versionNegotiation) {
  const project = mkdtempSync(join(tmpdir(), "purix-spike2-project-"));
  const home = mkdtempSync(join(tmpdir(), "purix-spike2-home-"));
  const transport = new StdioClientTransport({
    command: "node",
    args: [cliEntry, "mcp-serve"],
    cwd: project,
    env: { ...process.env, HOME: home, USERPROFILE: home, PURIX_MCP_AGENT_ID: "spike-wp-4-0-v2" },
    stderr: "ignore",
  });
  const client = new Client(
    { name: "wp-4-0-spike-v2", version: "0" },
    { capabilities: {}, ...(versionNegotiation === undefined ? {} : { versionNegotiation }) },
  );
  const row = { label, versionNegotiation: versionNegotiation ?? "(default)" };
  try {
    await Promise.race([
      client.connect(transport),
      new Promise((_, rej) => setTimeout(() => rej(new Error("connect timed out after 20s")), 20000)),
    ]);
    row.connected = true;
    row.protocolEra = client.getProtocolEra?.() ?? null;
    row.negotiatedProtocolVersion = client.getNegotiatedProtocolVersion?.() ?? null;
    row.serverVersion = client.getServerVersion?.() ?? null;
    row.serverCapabilities = client.getServerCapabilities?.() ?? null;
    try {
      const t = await client.listTools();
      row.listToolsCount = t.tools?.length ?? null;
    } catch (e) { row.listToolsError = String(e?.message ?? e).slice(0, 300); }
  } catch (e) {
    row.connected = false;
    row.error = { name: e?.name ?? null, code: e?.code ?? null, message: String(e?.message ?? e).slice(0, 400) };
  } finally {
    try { await client.close(); } catch { /* ignore */ }
    rmSync(project, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
  return row;
}

const out = {
  spikeRanAt: new Date().toISOString(),
  node: process.version,
  clientPackage: "@modelcontextprotocol/client",
  rows: [
    await attempt("default (legacy)", undefined),
    await attempt("auto: probe server/discover, fall back to initialize", { mode: "auto" }),
    await attempt("pin 2026-07-28: modern only, no fallback", { mode: { pin: "2026-07-28" } }),
  ],
};
console.log(JSON.stringify(out, null, 2));
process.exit(0);
