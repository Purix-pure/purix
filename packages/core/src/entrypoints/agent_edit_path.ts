// src/entrypoints/agent_edit_path.ts
//
// C1: the one check of a path an agent names in a ready edit (an inline file list, or a header of a unified diff). A leaf file: ingest.ts and
// agent_edit.ts both use it, and agent_edit.ts imports ingest.ts, so it cannot live in either.
import { PURIX_DIRNAME } from "../platform/layout.js";

/** Characters in a path. Same as the MCP path limit. */
export const AGENT_EDIT_PATH_CHARS = 1024;

export type EditPathCheck = { ok: true; path: string } | { ok: false; reason: string };

const WINDOWS_DRIVE = /^[A-Za-z]:/;

/**
 * Pure check of one path the agent named. Rejects what is not a plain project-relative path: empty, NUL, absolute (POSIX, Windows drive,
 * UNC, backslash-rooted), any ".." segment (with either slash), and anything inside `.git` or Purix's own state folder. Returns the path
 * with "/" separators and "." segments removed. It does not touch the disk; symlinks are checked by resolveSafePath afterwards.
 */
export function checkAgentEditPath(raw: unknown): EditPathCheck {
  if (typeof raw !== "string" || raw.trim() === "") return { ok: false, reason: "empty path" };
  if (raw.includes("\0")) return { ok: false, reason: "the path contains a NUL byte" };
  if (raw.length > AGENT_EDIT_PATH_CHARS) return { ok: false, reason: `the path is longer than ${AGENT_EDIT_PATH_CHARS} characters` };
  if (raw.startsWith("/") || raw.startsWith("\\") || WINDOWS_DRIVE.test(raw)) {
    return { ok: false, reason: `"${raw}" is an absolute path; give a path inside the project, relative to its root` };
  }
  const parts = raw.split(/[\\/]+/).filter((p) => p !== "" && p !== ".");
  if (parts.length === 0) return { ok: false, reason: "empty path" };
  if (parts.includes("..")) return { ok: false, reason: `"${raw}" is outside the target directory (it goes up with "..")` };
  if (parts.includes(".git") || parts.includes(PURIX_DIRNAME)) {
    return { ok: false, reason: `"${raw}" is inside ${parts.includes(".git") ? ".git" : PURIX_DIRNAME}, which Purix never lets an edit write to` };
  }
  return { ok: true, path: parts.join("/") };
}
