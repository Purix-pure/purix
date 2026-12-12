// WP-4.1 (MC-2): the output schemas of the tools that carry a verdict. PROVISIONAL until Mian settles PD-10: a published
// output schema is a one-way door. One definition per shape; the JSON Schema a client sees is derived from it by hand-written
// objects below and checked against the real results by output_schemas.test.ts.
import { APPROVAL_STATES, CHANGE_STATUSES } from "./outcome.js";

// Kept small on purpose: every tool's schema is part of the tool list an agent reads, so each character costs context.
const covers = { type: "object", description: "What the result covers and what it does not." };

/** purix_change, purix_modify, purix_create and purix_ingest. */
export const CHANGE_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    status: { type: "string", enum: [...CHANGE_STATUSES] },
    approvalId: { type: "string" },
    notTested: { type: "array", items: { type: "string" } },
    notChecked: { type: "array", items: { type: "string" } },
    covers,
    truncated: { type: "boolean" },
  },
  required: ["status", "covers"],
} as const;

/** purix_approval_status. */
export const APPROVAL_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string" },
    state: { type: "string", enum: [...APPROVAL_STATES] },
    covers,
    truncated: { type: "boolean" },
  },
  required: ["state", "covers"],
} as const;

export const OUTPUT_SCHEMAS: Record<string, object> = {
  purix_change: CHANGE_OUTPUT_SCHEMA,
  purix_modify: CHANGE_OUTPUT_SCHEMA,
  purix_create: CHANGE_OUTPUT_SCHEMA,
  purix_ingest: CHANGE_OUTPUT_SCHEMA,
  purix_approval_status: APPROVAL_OUTPUT_SCHEMA,
};
