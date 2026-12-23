// packages/cli/src/cli/commands/data_commands_json.ts
//
// WP-3.1: the `--json` forms of `tier-status`, `telemetry status`, `evidence report`, `lock`, `lang list`, `lang status`, `tools list`, `tools plan`,
// `config get` and `config list`. Each command file registers the flag and calls in here; its text form is not changed. The exit code is the text form's
// (emitJson sets it from the document) and what the text form prints to stderr still goes to stderr.
import { emitJson } from "../json_emit.js";
import { ConfigGetDoc, ConfigListDoc, EvidenceReportDoc, LangListDoc, LangStatusDoc, LockDoc, TelemetryStatusDoc, TierStatusDoc, ToolsListDoc, ToolsPlanDoc } from "../json_schemas.js";

const note = (line: string): void => { process.stderr.write(`${line}\n`); };

export async function tierStatusJson(ent: { tier: string; componentLimit: number | null; auditExport: boolean; webhooks: boolean }, refreshNote: string | null): Promise<void> {
  await emitJson(TierStatusDoc, "purix.tier-status", 0, { tier: ent.tier, componentLimit: ent.componentLimit, auditExport: ent.auditExport, webhooks: ent.webhooks, refreshNote });
}

export async function telemetryStatusJson(t: { state: string; crashDiagnostics: boolean; installId: string }, eff: { upload: boolean; reason: string }, ledgerRows: number): Promise<void> {
  await emitJson(TelemetryStatusDoc, "purix.telemetry.status", 0, {
    telemetry: t.state === "on" ? "on" : "off", sharingNow: eff.upload, sharingReason: eff.reason, crashDiagnostics: t.crashDiagnostics, installId: t.installId, ledgerRows, uploadAvailable: false,
  });
}

/** Same checks, same words and same exit code (2) as the text form's failures; the document says which state it was. */
export async function evidenceReportJson(): Promise<void> {
  const ev = await import("@purix/core/evidence/evidence");
  const r = ev.buildEvidenceBundle();
  const empty = { outcome: null, chain: null, components: [], markdown: null };
  if (r.state === "absent") {
    const message = "this folder has no Purix store, so there is no evidence to export. Run a Purix command here first, or cd to the project root.";
    note(`🛑 ${message}`);
    await emitJson(EvidenceReportDoc, "purix.evidence.report", 2, { state: "absent", message, ...empty });
    return;
  }
  if (r.state === "damaged") {
    const message = `the Purix store is unreadable (${r.detail}). Run \`purix check\` for details.`;
    note(`🛑 ${message}`);
    await emitJson(EvidenceReportDoc, "purix.evidence.report", 2, { state: "damaged", message, ...empty });
    return;
  }
  const bundle = r.bundle;
  const verification = ev.verifyBundleChain(bundle);
  await emitJson(EvidenceReportDoc, "purix.evidence.report", 0, {
    state: "ok", message: null,
    outcome: ev.overallOutcome(bundle.components),
    chain: { valid: verification.valid, recordCount: bundle.head.record_count, head: bundle.head.hash, reason: verification.reason ?? null },
    components: bundle.components.map((c) => ({ id: c.id, version: c.version, status: c.status, files: c.files, notTested: c.not_tested })),
    markdown: ev.renderPrReport(bundle, verification),
  });
}

/** A result that is also a failure: the same sentence on stderr as the text form prints, the same exit code, and a document that says why. */
export async function lockFailureJson(state: "none" | "damaged" | "empty", message: string): Promise<void> {
  note(`🛑 ${message}`);
  await emitJson(LockDoc, "purix.lock", 1, { state, message, file: null, components: null, files: null, missing: [] });
}

export async function lockWrittenJson(file: string, components: number, files: number, missing: { component: string; path: string }[]): Promise<void> {
  if (missing.length > 0) note(`  ⚠ ${missing.length} governed file(s) are missing on disk, so they cannot be checked later: ${missing.map((m) => `${m.component}: ${m.path}`).join(", ")}. Restore them and run \`purix lock\` again.`);
  await emitJson(LockDoc, "purix.lock", 0, { state: "written", message: `Wrote ${file} (${components} component(s), ${files} file(s)).`, file, components, files, missing });
}

type ToolsToolNeed = { capability: string; state: string; tool: { id: string; version: string } | null; note: string | null };
type PlanNeed = { need: { capability: string; language?: string }; state: string; chosen: { entry: { id: string; version: string }; reasons: string[] } | null; candidates: { entry: { id: string } }[]; note?: string; projectVersion?: string | null };

const toolNeed = (n: PlanNeed): ToolsToolNeed => ({ capability: n.need.capability, state: n.state, tool: n.chosen ? { id: n.chosen.entry.id, version: n.state === "project-provided" ? n.projectVersion ?? "unknown" : n.chosen.entry.version } : null, note: n.note ?? null });

export async function langListJson(rows: { id: string; minSupportedVersion: string; entitled: boolean; tier: string; needed: number; missing: number }[]): Promise<void> {
  await emitJson(LangListDoc, "purix.lang.list", 0, { languages: rows.map((r) => ({ id: r.id, minSupportedVersion: r.minSupportedVersion, entitled: r.entitled, tier: r.tier, tools: { needed: r.needed, missing: r.missing } })) });
}

/** An unknown language is a failed lookup (exit 1, as the text form). The document says `found: false`; the sentence also goes to stderr. */
export async function langStatusNotFoundJson(id: string, message: string): Promise<void> {
  note(message);
  await emitJson(LangStatusDoc, "purix.lang.status", 1, { id, found: false, message, minSupportedVersion: null, builtIn: null, capabilities: null, tools: [] });
}

export async function langStatusJson(id: string, minSupportedVersion: string, capabilities: Record<string, boolean> | null, needs: PlanNeed[]): Promise<void> {
  await emitJson(LangStatusDoc, "purix.lang.status", 0, { id, found: true, message: null, minSupportedVersion, builtIn: capabilities === null, capabilities, tools: needs.map(toolNeed) });
}

export async function toolsListJson(group: string | null, entries: { id: string; version: string; group: string; capabilities: string[]; languages: string[]; description: string }[]): Promise<void> {
  await emitJson(ToolsListDoc, "purix.tools.list", 0, { group, tools: entries.map((e) => ({ id: e.id, version: e.version, group: e.group, capabilities: [...e.capabilities], languages: [...e.languages], description: e.description })) });
}

export async function toolsPlanJson(languages: string[], allCatalogLanguages: boolean, warning: string | undefined, needs: PlanNeed[]): Promise<void> {
  await emitJson(ToolsPlanDoc, "purix.tools.plan", 0, {
    languages, allCatalogLanguages, warning: warning ?? null,
    plan: languages.map((language) => ({
      language,
      needs: needs.filter((x) => x.need.language === language).map((n) => ({ ...toolNeed(n), why: n.chosen ? [...n.chosen.reasons] : [], alsoAvailable: n.candidates.slice(1).map((c) => c.entry.id) })),
    })),
  });
}

export async function configGetJson(key: string, value: unknown): Promise<void> {
  const shown = value === undefined ? null : typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : String(value);
  await emitJson(ConfigGetDoc, "purix.config.get", 0, { key, set: value !== undefined, value: shown });
}

export async function configListJson(flows: { id: string; title: string; state: "on" | "off" | "not set up"; detail: string; sends: string; to: string; control: string; lastSent: string }[]): Promise<void> {
  await emitJson(ConfigListDoc, "purix.config.list", 0, { flows });
}
