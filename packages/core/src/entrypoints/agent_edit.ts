// src/entrypoints/agent_edit.ts
//
// C1 (pre-beta, package 1): the agent's own edit is the normal way a change reaches Purix. The agent already wrote the edit and
// already pays for its own model; Purix checks it in a copy and applies it only if the checks pass. Purix's own model call
// (purix_change / purix_modify without an edit) is the fallback for when no ready edit is given.
//
// This file holds the three things both front doors (the `purix ingest` command and the purix_ingest MCP tool) share:
//   1. ONE input shape for a ready edit, treated as untrusted data (paths in particular);
//   2. what the gate is told when no model rated the edit, which is the truth ("unclassified"), not an invented confidence;
//   3. the names of the two edit paths, as the receipt records them.
//
// The checks themselves (sandbox verification, secret and security gate, test-integrity, coverage, review notes, TrustGate, approval,
// audit record) are NOT here and are not copied: both doors keep calling the same functions the fallback path calls.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveSafePath } from "../gates/path_guard.js";
import { AGENT_EDIT_PATH_CHARS, checkAgentEditPath, type EditPathCheck } from "./agent_edit_path.js";
import { ingestDiff, type IngestResult, type IngestedFileChange } from "./ingest.js";

/** Which way a change was made, as the receipt and the audit chain record it. A change recorded before this field existed has neither. */
export const EDIT_PATH_AGENT = "agent_edit" as const;
export const EDIT_PATH_MODEL = "purix_model" as const;
export type EditPath = typeof EDIT_PATH_AGENT | typeof EDIT_PATH_MODEL;

export { checkAgentEditPath, type EditPathCheck };

export function isEditPath(v: unknown): v is EditPath {
  return v === EDIT_PATH_AGENT || v === EDIT_PATH_MODEL;
}

/** Decisions (guard rails against a runaway payload, not tuned numbers). The MCP schema repeats them as maxLength / maxItems. */
export const AGENT_EDIT_LIMITS = {
  /** Characters in an inline unified diff. */
  diffChars: 1_000_000,
  /** Files in one edit. A larger change is split into several. */
  files: 50,
  /** Characters of one file's new content. */
  fileChars: 1_000_000,
  /** Characters in a path. Same as the MCP path limit. */
  pathChars: AGENT_EDIT_PATH_CHARS,
  /** Characters in the agent's name. Same as the MCP sourceAgent limit. */
  agentChars: 100,
} as const;

/**
 * THE input of a ready edit. Exactly one of `diff` (a unified diff, the format git and every coding agent emit) or `files` (the whole
 * new text of each file) is given. `agent` says which agent sent it; it is audit text, never a trust input. A file to delete is
 * expressed as a diff (`+++ /dev/null`), the same as before.
 */
export interface AgentEditInput {
  agent: string | null;
  diff?: string;
  files?: { path: string; content: string }[];
}

/** The agent's name as audit text: trimmed, cut to the limit, null when empty or not text. */
export function cleanAgentName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, AGENT_EDIT_LIMITS.agentChars);
  return t === "" ? null : t;
}

async function readOrNull(fullPath: string): Promise<string | null> {
  try {
    return await readFile(fullPath, "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Turns a ready edit into the file changes everything downstream already understands (the same shape `ingestDiff` returns), or says why
 * not. Nothing is written. Every path is checked before the disk is read for it; a diff's own header paths get the same check inside
 * `ingestDiff`.
 */
export async function resolveAgentEdit(input: AgentEditInput, targetDir: string = process.cwd()): Promise<IngestResult> {
  const agent = cleanAgentName(input.agent);
  const hasDiff = input.diff !== undefined;
  const hasFiles = input.files !== undefined;
  if (hasDiff === hasFiles) {
    return { ok: false, reason: hasDiff ? "give either a diff or files, not both" : "give the edit as a diff or as files (path and full new content)" };
  }

  if (hasDiff) {
    if (typeof input.diff !== "string" || input.diff.trim() === "") return { ok: false, reason: "the diff is empty" };
    if (input.diff.length > AGENT_EDIT_LIMITS.diffChars) {
      return { ok: false, reason: `the diff is longer than ${AGENT_EDIT_LIMITS.diffChars} characters; split the change into smaller ones` };
    }
    return ingestDiff(input.diff, agent, targetDir);
  }

  const files = input.files;
  if (!Array.isArray(files) || files.length === 0) return { ok: false, reason: "files is empty" };
  if (files.length > AGENT_EDIT_LIMITS.files) return { ok: false, reason: `${files.length} files is more than the limit of ${AGENT_EDIT_LIMITS.files} in one edit; split the change into smaller ones` };

  const out: IngestedFileChange[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    if (f === null || typeof f !== "object") return { ok: false, reason: "each file needs a path and its full new content" };
    const checked = checkAgentEditPath((f as { path?: unknown }).path);
    if (!checked.ok) return { ok: false, reason: `file "${String((f as { path?: unknown }).path)}": ${checked.reason}` };
    const content = (f as { content?: unknown }).content;
    if (typeof content !== "string") return { ok: false, reason: `file "${checked.path}": content must be text` };
    if (content.includes("\0")) return { ok: false, reason: `file "${checked.path}": content has a NUL byte; Purix checks text files only` };
    if (content.length > AGENT_EDIT_LIMITS.fileChars) return { ok: false, reason: `file "${checked.path}": longer than ${AGENT_EDIT_LIMITS.fileChars} characters` };
    if (seen.has(checked.path)) return { ok: false, reason: `file "${checked.path}" is listed twice` };
    seen.add(checked.path);
    const safe = resolveSafePath(targetDir, checked.path);
    if (!safe.ok) return { ok: false, reason: `file "${checked.path}": ${safe.reason}` };
    let before: string | null;
    try {
      before = await readOrNull(join(targetDir, checked.path));
    } catch (err) {
      return { ok: false, reason: `file "${checked.path}" could not be read to compare: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (before === content) continue; // nothing to change in this file
    out.push({ path: checked.path, new_content: content, status: before === null ? "added" : "modified" });
  }
  if (out.length === 0) return { ok: false, reason: "every file already holds exactly this content, so there is nothing to change" };
  return { ok: true, files: out, provenance: { source_type: "external_diff", source_agent: agent } };
}

/**
 * What the TrustGate is told about an edit no model rated. `classifier: "none"` is read first by the gate (a person confirms) and the decision
 * log writes the confidence as null; `confidence: 0` is a placeholder the gate never reads for this input. The contract is treated as
 * changed because nobody checked: the same worst case `acceptDrift` uses for "genuinely unknown", which also re-verifies the dependents.
 */
export const UNCLASSIFIED_EDIT = { confidence: 0, contractChanging: true, classifier: "none" } as const;
