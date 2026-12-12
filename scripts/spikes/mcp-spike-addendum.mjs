// WP-4.9 step 1, addendum probe client. Throwaway; raw newline-delimited JSON-RPC, so answers come from the wire.
// Setup (outside the repo): mkdir S && cd S && npm init -y && npm install @modelcontextprotocol/server@2.4.0 @modelcontextprotocol/client@2.4.0 zod
// Run: SPIKE_V2_DIR=S node scripts/spikes/mcp-spike-addendum.mjs
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const server = join(dirname(fileURLToPath(import.meta.url)), "mcp-spike-addendum-server.mjs");
if (!process.env.SPIKE_V2_DIR) { console.error("Set SPIKE_V2_DIR"); process.exit(2); }

function session(mode) {
  const child = spawn("node", [server], { env: { ...process.env, MODE: mode }, stdio: ["pipe", "pipe", "pipe"] });
  let err = ""; child.stderr.on("data", (d) => { err += d; });
  const pending = new Map(); const serverRequests = []; let onServerRequest = null;
  createInterface({ input: child.stdout }).on("line", (l) => {
    let m; try { m = JSON.parse(l); } catch { return; }
    if (m.id !== undefined && m.method === undefined && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method && m.id !== undefined) { serverRequests.push(m); onServerRequest?.(m); }
  });
  let n = 1;
  const send = (o) => child.stdin.write(JSON.stringify(o) + "\n");
  const rpc = (method, params, ms = 8000) => new Promise((res) => { const id = n++; const t = setTimeout(() => { pending.delete(id); res({ timeout: true, method }); }, ms); pending.set(id, (m) => { clearTimeout(t); res(m); }); send({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) }); });
  return { rpc, send, serverRequests, setHandler: (f) => { onServerRequest = f; }, close: () => child.kill(), err: () => err };
}
const META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": { elicitation: {} }, "io.modelcontextprotocol/clientInfo": { name: "probe", version: "0" } };
const out = { ranAt: new Date().toISOString(), node: process.version };

// Cell 1: hand-written low-level Server behind serveStdio.
{
  const s = session("lowlevel");
  const discover = await s.rpc("server/discover", { _meta: META });
  const modernList = await s.rpc("tools/list", { _meta: META });
  out.cell1_lowlevel_server = { discover, modern_tools_list: modernList };
  s.close();
  const t = session("lowlevel");
  const init = await t.rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "probe", version: "0" } });
  t.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  const call = await t.rpc("tools/call", { name: "echo", arguments: {} });
  out.cell1_lowlevel_server_legacy_client = { initialize: init, tools_call: call };
  t.close();
}
// Cell 2: input_required served to a 2025 client (declares elicitation) and to a 2025 client that does not declare it, and to a modern client.
{
  const s = session("mcp");
  s.setHandler((req) => { if (req.method === "elicitation/create") s.send({ jsonrpc: "2.0", id: req.id, result: { action: "accept", content: { confirm: true } } }); });
  const init = await s.rpc("initialize", { protocolVersion: "2025-11-25", capabilities: { elicitation: {} }, clientInfo: { name: "probe", version: "0" } });
  s.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  const call = await s.rpc("tools/call", { name: "ask", arguments: {} }, 15000);
  out.cell2_legacy_client_with_elicitation = { initialize_protocolVersion: init.result?.protocolVersion, tools_call: call, elicitation_requests_seen: s.serverRequests.map((r) => ({ method: r.method, message: r.params?.message })) };
  s.close();
  const u = session("mcp");
  await u.rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "probe", version: "0" } });
  u.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  out.cell2_legacy_client_without_elicitation = { tools_call: await u.rpc("tools/call", { name: "ask", arguments: {} }) };
  u.close();
  const m = session("mcp");
  out.cell2_modern_client = { tools_call: await m.rpc("tools/call", { name: "ask", arguments: {}, _meta: META }) };
  m.close();
}
console.log(JSON.stringify(out, null, 1));
setTimeout(() => process.exit(0), 200);
