// packages/cli/src/cli/json_schemas.ts
//
// WP-3.1: one Zod schema per `--json` document of the commands finished in the second round (the first five, `check`, `doctor`, `digest`,
// `provider list` and `provider status`, keep the schemas in json_output.process.test.ts). A command passes its data through emitJson (cli/json_emit.ts),
// which checks it against the schema before writing; the process tests parse stdout with the same schema. docs/CLI_JSON.md lists the fields in words.
//
// Objects that core owns (the observability report, the call report, the audit trail) are loose: a field core adds later is carried through and
// is not an error here. Only the fields this file names are promised.
import { z } from "zod";

/** The four envelope fields every document carries (core cli-io/json_output.ts). */
const envelope = <N extends string>(name: N) => ({ schema: z.literal(name), version: z.literal(1), exitCode: z.number().int(), exitWord: z.string() });
const doc = <N extends string, T extends z.ZodRawShape>(name: N, shape: T) => z.object({ ...envelope(name), ...shape });
const looseDoc = <N extends string, T extends z.ZodRawShape>(name: N, shape: T) => z.looseObject({ ...envelope(name), ...shape });

const nullableString = z.string().nullable();

// ---- stats ---------------------------------------------------------------------------------------------------------------

const Rate = z.looseObject({ rate: z.number().nullable(), count: z.number(), total: z.number() });
export const ObservabilityReportSchema = z.looseObject({
  totalRequests: z.number(),
  escalation: Rate,
  verificationFailureClusters: z.array(z.looseObject({ key: z.string(), count: z.number() })),
  confidenceTrend: z.looseObject({ direction: z.enum(["up", "down", "flat"]) }).nullable(),
  reconciliationCount: z.number(),
  approvalStats: z.array(z.looseObject({ checkpointKind: z.string(), approved: z.number(), declined: z.number(), rate: z.number() })),
  approvalFatigueWarnings: z.array(z.string()),
  idiomFindingRate: Rate,
  testIntegrityFlagRate: Rate,
  coverageGateFlagRate: Rate,
  libraryGrowth: z.looseObject({ totalPromoted: z.number(), weeks: z.array(z.looseObject({ weekStart: z.string(), count: z.number() })) }),
});

export const StatsDoc = doc("purix.stats", {
  state: z.enum(["none", "ok"]),
  /** The "no Purix state" sentence when state is "none", else null. */
  message: nullableString,
  report: ObservabilityReportSchema.nullable(),
  /** The local usage summary, as the text lines `purix stats` prints (empty when the ledger has nothing in the window). Text, not numbers. */
  usageLines: z.array(z.string()),
});

export const StatsCallsDoc = doc("purix.stats.calls", {
  state: z.enum(["none", "ok"]),
  message: nullableString,
  calls: z.looseObject({
    totalCalls: z.number(),
    byType: z.array(z.looseObject({ callType: z.string(), count: z.number() })),
    byModel: z.array(z.looseObject({ provider: z.string(), model: z.string(), count: z.number() })),
    estimateRatios: z.array(z.looseObject({ provider: z.string(), samples: z.number() })),
    cachedInputShare: z.number().nullable(),
    priceUnknownProviders: z.array(z.string()),
    confidenceByOutcome: z.array(z.looseObject({ bucket: z.string(), count: z.number() })),
    confidenceWithoutChange: z.number(),
  }).nullable(),
  repair: z.object({
    episodes: z.number(),
    fixedAtRound: z.array(z.number()),
    notFixed: z.number(),
    /** Calls and recorded spend of the "repair" call type, or null when the call log has no such row. */
    repairCalls: z.number().nullable(),
    repairCostUsd: z.number().nullable(),
  }).nullable(),
});

// ---- library -------------------------------------------------------------------------------------------------------------

export const LibraryDoc = doc("purix.library", {
  state: z.enum(["none", "ok"]),
  message: nullableString,
  entries: z.array(z.object({
    id: z.string(),
    componentId: z.string(),
    operation: z.string(),
    description: z.string(),
    usageCount: z.number(),
    promotedAt: z.string(),
    lastUsedAt: z.string(),
    language: nullableString,
    /** How many edits the entry holds. The edits themselves (code) are not part of the document. */
    editCount: z.number(),
  })),
});

// ---- audit ---------------------------------------------------------------------------------------------------------------

export const AuditDoc = doc("purix.audit", {
  pinning: z.array(z.object({ name: z.string(), declaredRange: z.string(), section: z.enum(["dependencies", "devDependencies"]), reason: z.string() })),
  /** The vulnerability scan. `ran: false` with a reason is "not checked", which is not the same as no findings. */
  vuln: z.object({
    ran: z.boolean(),
    reason: nullableString,
    findings: z.array(z.object({ module: z.string(), severity: z.enum(["low", "moderate", "high", "critical"]), title: z.string(), url: z.string(), range: z.string() })),
  }).nullable(),
  trackedFileCount: z.number(),
  /** null: no manifest-tracked files, so no idiom check was attempted. */
  idiom: z.object({
    ran: z.boolean(),
    skippedReason: nullableString,
    findings: z.array(z.object({ path: z.string(), line: z.number(), rule: z.string(), message: z.string() })),
  }).nullable(),
});

// ---- audit-log -----------------------------------------------------------------------------------------------------------

/** The audit trail: the envelope and then the same fields `audit-log trail --format json` prints, at the top level. */
export const AuditTrailDoc = looseDoc("purix.audit-log.trail", {
  state: z.enum(["none", "ok"]),
  message: nullableString.optional(),
  entries: z.array(z.looseObject({ component_id: z.string(), version: z.number(), operation: z.string(), timestamp: z.string() })).optional(),
  generated_at: z.string().optional(),
  component_filter: nullableString.optional(),
  since: nullableString.optional(),
  overrides_not_attached: z.array(z.unknown()).optional(),
  note: z.string().optional(),
});

export const AuditVerifyDoc = doc("purix.audit-log.verify", {
  state: z.enum(["none", "damaged", "bad_input", "empty", "anchored", "not_anchored", "failed"]),
  /** The sentence a person reads (the same words that go to stderr or stdout without --json). */
  message: z.string(),
  recordCount: z.number().nullable(),
  /** The chain head a commit (or --expect-head) vouches for. Only when state is "anchored". */
  anchor: z.object({ head: z.string(), source: z.string() }).nullable(),
  newerRecords: z.number().nullable(),
  compromisedIndex: z.number().nullable(),
});

// ---- diagnostics, tier-status, telemetry status --------------------------------------------------------------------------

export const DiagnosticsDoc = doc("purix.diagnostics", {
  /** Recent log lines, newest first, already redacted by the same function the text form uses. */
  logs: z.array(z.string()),
});

export const TierStatusDoc = doc("purix.tier-status", {
  tier: z.string(),
  /** null means unlimited. */
  componentLimit: z.number().nullable(),
  auditExport: z.boolean(),
  webhooks: z.boolean(),
  /** null when the refresh from the server worked or was not needed; else the reason it did not (the same note goes to stderr). */
  refreshNote: nullableString,
});

export const TelemetryStatusDoc = doc("purix.telemetry.status", {
  telemetry: z.enum(["on", "off"]),
  sharingNow: z.boolean(),
  /** enabled | not_enabled | do_not_track | ci */
  sharingReason: z.string(),
  crashDiagnostics: z.boolean(),
  installId: z.string(),
  ledgerRows: z.number(),
  uploadAvailable: z.literal(false),
});

// ---- evidence report, lock -----------------------------------------------------------------------------------------------

export const EvidenceReportDoc = doc("purix.evidence.report", {
  state: z.enum(["ok", "absent", "damaged"]),
  message: nullableString,
  /** pass | fail | skipped | not-applicable, or null when there is no readable store. */
  outcome: nullableString,
  chain: z.object({ valid: z.boolean(), recordCount: z.number(), head: z.string(), reason: nullableString }).nullable(),
  components: z.array(z.object({ id: z.string(), version: z.union([z.number(), z.string()]), status: z.string(), files: z.array(z.string()), notTested: z.array(z.string()) })),
  /** The Markdown report, as `purix evidence report` prints it. */
  markdown: nullableString,
});

export const LockDoc = doc("purix.lock", {
  state: z.enum(["written", "none", "damaged", "empty"]),
  message: z.string(),
  file: nullableString,
  components: z.number().nullable(),
  files: z.number().nullable(),
  /** Governed files that are missing on disk, so they cannot be checked later. */
  missing: z.array(z.object({ component: z.string(), path: z.string() })),
});

// ---- approve (list mode) -------------------------------------------------------------------------------------------------

export const ApproveListDoc = doc("purix.approve.list", {
  /** pending: only requests waiting for an answer (the default). all: with --all, finished and expired ones too. */
  scope: z.enum(["pending", "all"]),
  /** The sentence the text form prints when there is nothing to list, else null. */
  message: nullableString,
  /** The rows the text form prints, in its order. Never a diff, a payload or a secret: the same one-line summary the text form shows. */
  requests: z.array(z.object({ id: z.string(), state: z.string(), tool: z.string(), componentId: nullableString, expiresAt: z.string(), summary: z.string() })),
});

// ---- lang ----------------------------------------------------------------------------------------------------------------

export const LangListDoc = doc("purix.lang.list", {
  languages: z.array(z.object({
    id: z.string(),
    minSupportedVersion: z.string(),
    entitled: z.boolean(),
    tier: z.string(),
    /** How many of the tools this language needs the catalog names, and how many of those are missing here. */
    tools: z.object({ needed: z.number(), missing: z.number() }),
  })),
});

const ToolNeed = z.object({
  capability: z.string(),
  /** installed | project-provided | missing | no-candidate */
  state: z.string(),
  tool: z.object({ id: z.string(), version: z.string() }).nullable(),
  note: nullableString,
});

export const LangStatusDoc = doc("purix.lang.status", {
  id: z.string(),
  found: z.boolean(),
  /** Set when found is false: the sentence that also goes to stderr. */
  message: nullableString,
  minSupportedVersion: nullableString,
  /** True for a built-in language with no separate pack. */
  builtIn: z.boolean().nullable(),
  capabilities: z.record(z.string(), z.boolean()).nullable(),
  tools: z.array(ToolNeed),
});

// ---- tools ---------------------------------------------------------------------------------------------------------------

export const ToolsListDoc = doc("purix.tools.list", {
  group: nullableString,
  tools: z.array(z.object({ id: z.string(), version: z.string(), group: z.string(), capabilities: z.array(z.string()), languages: z.array(z.string()), description: z.string() })),
});

export const ToolsPlanDoc = doc("purix.tools.plan", {
  languages: z.array(z.string()),
  /** True when no project files were found and no --for was given, so every language in the catalog is shown. */
  allCatalogLanguages: z.boolean(),
  warning: nullableString,
  plan: z.array(z.object({
    language: z.string(),
    needs: z.array(ToolNeed.extend({ why: z.array(z.string()), alsoAvailable: z.array(z.string()) })),
  })),
});

// ---- config --------------------------------------------------------------------------------------------------------------

export const ConfigGetDoc = doc("purix.config.get", {
  key: z.string(),
  set: z.boolean(),
  /** The stored value (a string, number or true/false), or null when it is not set. */
  value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
});

export const ConfigListDoc = doc("purix.config.list", {
  flows: z.array(z.object({
    id: z.string(), title: z.string(), state: z.enum(["on", "off", "not set up"]), detail: z.string(),
    sends: z.string(), to: z.string(), control: z.string(), lastSent: z.string(),
  })),
});


// ---- secret status (security.ts) -----------------------------------------------------------------------------------------

/** Where credentials are kept and facts about each entry. A key value is never part of it, only its length. */
export const SecretStatusDoc = doc("purix.secret.status", {
  store: z.string(),
  entries: z.array(z.object({
    name: z.string(), ageDays: z.number(), rotationCount: z.number(), rotationDue: z.boolean(), backend: z.string(), length: z.number().nullable(),
    /** True when Purix never reads an entry with this name; `meant` is the name it was probably meant to have. */
    neverRead: z.boolean(), meant: nullableString, differsFromEnvironment: z.boolean(),
  })),
  oldStore: z.object({ file: nullableString, entries: z.array(z.object({ name: z.string(), movable: z.boolean() })) }),
});

// ---- the results of change, create, modify, delete, undo (round 3, session 2; merged with the WP-3.6 snapshot rule) ----------
// One document per command, each with its own literal `schema` name, because json_schemas_snapshot.ts keys the recorded schemas by that literal.

const actionResult = {
  /** applied: a component record changed. dry_run: --dry-run and nothing changed. not_applied: a "no", a question nobody could answer, or nothing to do. failed: a non-zero exit. */
  state: z.enum(["applied", "not_applied", "dry_run", "failed"]),
  dryRun: z.boolean(),
  /** Read from the store before and after the run, so it does not depend on the path the command took. */
  components: z.array(z.object({ id: z.string(), action: z.enum(["created", "updated", "deleted"]), version: z.number().nullable() })),
};
export const ChangeResultDoc = doc("purix.change", actionResult);
export const CreateResultDoc = doc("purix.create", actionResult);
export const ModifyResultDoc = doc("purix.modify", actionResult);
export const DeleteResultDoc = doc("purix.delete", actionResult);
export const UndoResultDoc = doc("purix.undo", actionResult);
/** Any of the five (not a document schema of its own: it has no `shape`, so the snapshot skips it and records the five above). */
export const ActionResultDoc = z.union([ChangeResultDoc, CreateResultDoc, ModifyResultDoc, DeleteResultDoc, UndoResultDoc]);
