// WP-4.0 spike, third probe. Throwaway: scripts/spikes/, not shipped, not run by CI, no model, no child process.
// Question: with the SDK this repo uses (1.x, low-level `Server`, as server.ts does), can a handler put the 2026-07-28
// result fields (`ttlMs`, `cacheScope`, `resultType`) on a tools/list result, and does an outputSchema on a tool survive?
// It links a low-level Server and a v1 Client through the SDK's in-memory transport and prints the frame the server SENT.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const [clientT, serverT] = InMemoryTransport.createLinkedPair();
const sent = [];
const origSend = serverT.send.bind(serverT);
serverT.send = (m, o) => { sent.push(m); return origSend(m, o); };

const server = new Server({ name: "spike", version: "0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, () => ({
  tools: [{
    name: "t", description: "d", inputSchema: { type: "object", properties: {} },
    outputSchema: { type: "object", properties: { status: { enum: ["applied"] } }, required: ["status"] },
  }],
  resultType: "complete", ttlMs: 60000, cacheScope: "public",
}));
await server.connect(serverT);
const client = new Client({ name: "spike-client", version: "0" }, { capabilities: {} });
await client.connect(clientT);
const parsed = await client.listTools();
const frame = sent.find((m) => m.result?.tools);
console.log(JSON.stringify({
  frameSentByServer_resultKeys: Object.keys(frame.result).sort(),
  frameSentByServer_ttlMs: frame.result.ttlMs, cacheScope: frame.result.cacheScope, resultType: frame.result.resultType,
  toolHasOutputSchemaOnWire: Boolean(frame.result.tools[0].outputSchema),
  v1ClientParsedKeys: Object.keys(parsed).sort(),
}, null, 2));
await client.close();
