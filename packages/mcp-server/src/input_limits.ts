// WP-4.2 (MC-3): the longest each free-text MCP input may be. One table, so the schema a client sees (maxLength) and the
// check the server runs come from the same number. Where a handler already had a limit the number is that limit; the
// rest are decisions made in WP-4.2 (recorded in docs/MCP_SURFACE.md, section 2), picked to be generous for real use
// and small enough that one argument cannot fill an agent's context.
export const INPUT_LIMITS = {
  /** An approval request id (they look like apr-0123456789ab). Decision. */
  approvalId: 64,
  /** A component id or name. Decision. */
  componentId: 200,
  /** What a change should do. Was already enforced for purix_change. */
  intent: 4000,
  /** One modify instruction. Matches MAX_STEP_INSTRUCTION_CHARS, the limit a change-set step already has. */
  instruction: 4000,
  /** Text that names a component, file or symbol. Decision. */
  query: 1000,
  /** A path the agent asks Purix to read. Decision (below common filesystem limits). */
  path: 1024,
  /** A file path or an indexed symbol name. Decision. */
  target: 500,
  /** A name an agent gives itself as the source of a diff. Decision. */
  sourceAgent: 100,
  /** An ISO timestamp. Decision. */
  since: 64,
  /** What a tool is needed for, in plain words. Decision. */
  purpose: 200,
  /** A tool id. Was already enforced for purix_tools_request_install. */
  toolId: 60,
  /** Why a tool is wanted. consent.ts cuts it to this length (MAX_REASON); the schema now says so. */
  reason: 200,
  /** C1: an inline diff in purix_ingest. The same numbers as AGENT_EDIT_LIMITS in core (a test pins that they match). Decision. */
  editDiff: 1_000_000,
  /** C1: files in one purix_ingest edit. Decision. */
  editFiles: 50,
  /** C1: the new content of one file in purix_ingest. Decision. */
  editFileContent: 1_000_000,
  /** One language name. Was already enforced for purix_tools_plan (entries over it were dropped). */
  language: 40,
  /** How many languages one call may name. Decision. */
  languages: 20,
  /** The legacy comma-separated languages string of purix_index. Decision. */
  languagesLegacy: 400,
} as const;

/** Inputs whose handler already cuts or refuses over-long text in its own words (a test pins them), so the generic check leaves them. The schema still declares the limit. */
export const CUT_NOT_REFUSED: ReadonlySet<string> = new Set(["purix_tools_request_install.reason", "purix_remember.note"]);

interface DeclaredTool {
  name: string;
  inputSchema?: { properties?: object };
}

/**
 * Refuses a string argument longer than the maxLength its tool declares. Reads the declared schema, so the number a
 * client was shown and the number enforced cannot differ. Throws an Error whose text tells the agent what to do.
 */
export function checkDeclaredInputLimits(tools: readonly DeclaredTool[], toolName: string, args: unknown): void {
  const tool = tools.find((t) => t.name === toolName);
  if (!tool || typeof args !== "object" || args === null) return;
  const props = (tool.inputSchema?.properties ?? {}) as Record<string, { maxLength?: number } | undefined>;
  for (const [field, schema] of Object.entries(props)) {
    if (!schema) continue;
    const value = (args as Record<string, unknown>)[field];
    if (typeof value !== "string" || typeof schema.maxLength !== "number") continue;
    if (CUT_NOT_REFUSED.has(`${toolName}.${field}`)) continue;
    if (value.length > schema.maxLength) {
      throw new Error(`${field} is too long (${value.length} characters; ${toolName} takes at most ${schema.maxLength}). Call ${toolName} again with a shorter ${field}.`);
    }
  }
}
