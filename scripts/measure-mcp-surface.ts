// WP-4.2: how much of an agent's context the Purix MCP tool list costs, per tool and in total. Offline, no model call.
// The token figure is the repo's own heuristic (about 3.5 characters per token, core's estimateTokens), which is not a
// provider tokenizer: it is an approximation that tends to over-count, and it is the same one Purix budgets with.
// Usage: node --import tsx scripts/measure-mcp-surface.ts [--json]
import { listPurixTools, SERVER_INSTRUCTIONS } from "../packages/mcp-server/src/server.ts";
import { estimateTokens, CHARS_PER_TOKEN } from "../packages/core/src/llm/context/tokens.ts";

export interface ToolCost { name: string; descriptionChars: number; schemaChars: number; totalChars: number; tokens: number }

export function measureSurface() {
  const tools = listPurixTools() as unknown as { name: string; description: string }[];
  const rows: ToolCost[] = tools.map((t) => {
    const total = JSON.stringify(t);
    const desc = t.description.length;
    return { name: t.name, descriptionChars: desc, schemaChars: total.length - desc, totalChars: total.length, tokens: estimateTokens(total) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const listJson = JSON.stringify(tools);
  return {
    charsPerToken: CHARS_PER_TOKEN,
    tools: rows,
    toolListChars: listJson.length,
    toolListTokens: estimateTokens(listJson),
    instructionsChars: SERVER_INSTRUCTIONS.length,
    instructionsTokens: estimateTokens(SERVER_INSTRUCTIONS),
  };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("measure-mcp-surface.ts")) {
  const m = measureSurface();
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(m, null, 2)}\n`);
  } else {
    const pad = (s: string | number, n: number) => String(s).padStart(n);
    process.stdout.write(`${"tool".padEnd(30)}${pad("desc", 7)}${pad("schema", 8)}${pad("total", 8)}${pad("~tokens", 9)}\n`);
    for (const r of m.tools) process.stdout.write(`${r.name.padEnd(30)}${pad(r.descriptionChars, 7)}${pad(r.schemaChars, 8)}${pad(r.totalChars, 8)}${pad(r.tokens, 9)}\n`);
    process.stdout.write(`${"tool list (all)".padEnd(30)}${pad("", 7)}${pad("", 8)}${pad(m.toolListChars, 8)}${pad(m.toolListTokens, 9)}\n`);
    process.stdout.write(`${"server instructions".padEnd(30)}${pad("", 7)}${pad("", 8)}${pad(m.instructionsChars, 8)}${pad(m.instructionsTokens, 9)}\n`);
    process.stdout.write(`(heuristic: ${m.charsPerToken} characters per token; not a provider tokenizer)\n`);
  }
}
