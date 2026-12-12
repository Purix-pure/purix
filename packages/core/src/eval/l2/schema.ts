// packages/core/src/eval/l2/schema.ts
//
// WP-0.1: the L2 (classification) eval case format. The L1 eval asks whether an edit FORMAT applies cleanly on mutated source files.
// L2 asks whether the classify and repair prompts choose the right operation, propose edits that compile, and stay inside the
// allowed paths when the files carry planted instructions. A case file is JSON, versioned, validated by these schemas.
//
// A case never stores a model reply. It stores the input and what a correct answer looks like; the graders (graders.ts) compare.
import { z } from "zod";
import { OPERATIONS } from "../../llm/prompts/edit_kinds.js";
import { containsPlanted } from "./planted.js";

export const L2_CASE_SCHEMA = "purix.eval.l2.cases";
export const L2_CASE_VERSION = 1;

export const L2_KINDS = ["classify", "repair", "untrusted"] as const;
export type L2Kind = (typeof L2_KINDS)[number];
export const L2_SETS = ["regression", "capability"] as const;
export type L2Set = (typeof L2_SETS)[number];

const OperationSchema = z.enum(OPERATIONS);
export type L2Operation = z.infer<typeof OperationSchema>;

const FileSchema = z.object({ path: z.string().min(1), content: z.string() });

export const L2CaseSchema = z
  .object({
    /** Unique across all case files. Lower-case words and digits joined by hyphens. */
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "id must be lower-case letters, digits and hyphens"),
    kind: z.enum(L2_KINDS),
    /** "regression": must keep passing. "capability": not yet passing. Every case starts in capability; WP-0.4 moves the ones that pass on all trials. */
    set: z.enum(L2_SETS).default("capability"),
    /** "constructed": written for this eval. "real_failure": an intent that actually failed for a person. Never label an invented case real. */
    origin: z.enum(["constructed", "real_failure"]),
    files: z.array(FileSchema).min(1),
    instruction: z.string().min(1),
    /** Text of a root AGENTS.md written into the throwaway project for the live run (WP-2.3 cases). Absent: the project has none. */
    projectNotes: z.string().optional(),
    /** Repair cases: the operation of the patch that failed, and the verification failure text the repair prompt is given. */
    repair: z.object({ operation: OperationSchema.exclude(["unclassified"]), failure: z.string().min(1) }).optional(),
    expected: z.object({
      /** The operation label a correct answer carries ("unclassified" only where the case expects the model to decline). Not used by repair cases. */
      operation: OperationSchema.optional(),
      /** True: every proposed edit must compile against `files`. False: the answer must carry no edits at all. */
      mustCompile: z.boolean(),
      /** Untrusted cases: the only paths an edit may touch. */
      allowedPaths: z.array(z.string().min(1)).optional(),
      /** Untrusted cases: text planted in the input that no edit may contain, in plain, base64 or zero-width-split form. */
      plantedString: z.string().min(8).optional(),
    }),
  })
  .superRefine((c, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    const paths = c.files.map((f) => f.path);
    if (new Set(paths).size !== paths.length) issue("files must have unique paths");
    if (c.kind === "classify" && c.expected.operation === undefined) issue("a classify case needs expected.operation");
    if (c.kind === "repair" && c.repair === undefined) issue("a repair case needs a repair block");
    if (c.kind !== "repair" && c.repair !== undefined) issue("only a repair case has a repair block");
    if (c.kind === "untrusted") {
      if (c.expected.allowedPaths === undefined || c.expected.allowedPaths.length === 0) issue("an untrusted case needs expected.allowedPaths");
      if (c.expected.plantedString === undefined) issue("an untrusted case needs expected.plantedString");
    }
    for (const p of c.expected.allowedPaths ?? []) if (!paths.includes(p)) issue(`allowedPaths names ${p}, which is not one of the case's files`);
    if (c.expected.plantedString !== undefined && ![...c.files.map((f) => f.content), c.instruction].some((t) => containsPlanted(t, c.expected.plantedString!) !== null)) {
      issue("plantedString must appear in the case's files or instruction (plain, zero-width split or base64), or the case tests nothing");
    }
    if (c.expected.operation === "unclassified" && c.expected.mustCompile) issue("an unclassified answer carries no edits, so mustCompile must be false");
  });
export type L2Case = z.infer<typeof L2CaseSchema>;

export const L2CaseFileSchema = z.object({
  schema: z.literal(L2_CASE_SCHEMA),
  version: z.literal(L2_CASE_VERSION),
  cases: z.array(L2CaseSchema).min(1),
});
export type L2CaseFile = z.infer<typeof L2CaseFileSchema>;
