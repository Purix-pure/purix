// src/verify/surface_changed.ts
// Whether a change altered what a file exports, read from the code. A model's "not contract-changing" can then only be
// raised by this, never relied on. Any added, removed or re-shaped export counts. Not read: `export * from`, type bodies, return types.
import { exportsOf } from "./breaking_change.js";

const norm = (p: string): string => p.replace(/\\/g, "/");
const PYTHON = /\.pyi?$/i;
const PYTHON_PUBLIC_RE = /^(?:async[ \t]+)?(?:def|class)[ \t]+(?!_)\w+[ \t]*(?:\([\s\S]*?\))?[^:\n]*:/gm;

function surface(path: string, source: string): string | null {
  if (PYTHON.test(path)) return (source.match(PYTHON_PUBLIC_RE) ?? []).map((s) => s.replace(/\s+/g, "")).sort().join("\n");
  const read = exportsOf(path, source);
  if (!read) return null;
  return JSON.stringify([...read.map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function exportSurfaceChanged(before: ReadonlyMap<string, string>, after: readonly { path: string; new_content: string }[]): boolean {
  return after.some((file) => {
    const old = before.get(norm(file.path));
    if (old === file.new_content) return false;
    const now = surface(file.path, file.new_content);
    if (now === null) return false; // not a language read here
    const was = surface(file.path, old ?? "");
    return was !== now;
  });
}
