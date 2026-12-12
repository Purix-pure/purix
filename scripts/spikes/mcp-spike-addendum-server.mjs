// WP-4.9 step 1, addendum probe server. Throwaway: kept in scripts/spikes/, not shipped, not run by CI, NOT a repo dependency.
// Serves over stdio with @modelcontextprotocol/server 2.4.0 (installed outside the repo, see mcp-spike-addendum.mjs).
//   MODE=lowlevel : a hand-written low-level `Server` (the class Purix's server.ts is built on in 1.x) with tools/list + tools/call.
//   MODE=mcp      : an `McpServer` whose tool returns `inputRequired` (elicitation) until the answer arrives.
import { pathToFileURL } from "node:url";
import { join } from "node:path";
const dir = process.env.SPIKE_V2_DIR;
const pkg = join(dir, "node_modules", "@modelcontextprotocol", "server", "dist");
const { Server, McpServer, inputRequired, acceptedContent } = await import(pathToFileURL(join(pkg, "index.mjs")).href);
const { serveStdio } = await import(pathToFileURL(join(pkg, "stdio.mjs")).href);
const { z } = await import(pathToFileURL(join(dir, "node_modules", "zod", "index.js")).href);
const info = { name: "wp-4-9-probe", version: "0" };

serveStdio(({ era } = {}) => {
  if (process.env.MODE === "mcp") {
    const s = new McpServer(info);
    const schema = z.object({ confirm: z.boolean() });
    s.registerTool("ask", { description: "asks for confirmation", inputSchema: z.object({}) }, async (_a, ctx) => {
      const got = acceptedContent(ctx.mcpReq.inputResponses, "confirm", schema);
      if (got === undefined) return inputRequired({ inputRequests: { confirm: inputRequired.elicit({ message: "Proceed?", requestedSchema: schema }) } });
      return { content: [{ type: "text", text: `answered confirm=${got.confirm} (era ${era})` }] };
    });
    return s;
  }
  const s = new Server(info, { capabilities: { tools: {} } });
  s.setRequestHandler("tools/list", async () => ({ tools: [{ name: "echo", description: "e", inputSchema: { type: "object", properties: {} } }] }));
  s.setRequestHandler("tools/call", async () => ({ content: [{ type: "text", text: `ok (era ${era})` }] }));
  return s;
});
