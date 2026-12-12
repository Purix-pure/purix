// src/manifest/edges.ts
//
// S3.1: dependency edges between GOVERNED components, derived on demand from import statements and stored in the fields the manifest
// already has (`depends_on`, `depended_on_by`). Nothing here indexes the repository: an edge is learned by reading the files of the
// component being adopted or changed (and, at adoption only, the files of the other governed components that might import it).
//
// Why it matters: `getDependents` (verify/impact.ts) reads `depended_on_by`. For an adopted component that field was always empty,
// so a contract change never re-checked the code that imports it. With edges, it does.
//
// Limits, stated: only static `import`/`export ... from`/`require("...")`/`import("...")` with a string literal are seen; a computed
// specifier is not. Only JavaScript and TypeScript files are read (Python edges are not derived yet). A package import is not an edge.
// Old manifests have these two fields empty or absent and still load: every read here uses `?? []`.
import { importTargetsOnDisk, loadAliases, type AliasConfig } from "../verify/test_discovery.js";
import { storedPosixPath } from "../platform/layout.js";
import type { ManifestEntry } from "./schema.js";

const INDEX_ID = "purix-codebase-index";

export type OwnerMap = Map<string, string>;

/** file (POSIX path) -> id of the governed component that owns it. The aggregate index row owns nothing. */
export function ownerMap(manifest: ManifestEntry[]): OwnerMap {
  const m: OwnerMap = new Map();
  for (const e of manifest) {
    if (e.component_id === INDEX_ID) continue;
    for (const f of e.files ?? []) if (!m.has(storedPosixPath(f))) m.set(storedPosixPath(f), e.component_id);
  }
  return m;
}

/** The ids of the OTHER governed components whose files `entry`'s files import. */
export function forwardDependencies(entry: ManifestEntry, owners: OwnerMap, baseDir: string, aliases: AliasConfig = loadAliases(baseDir)): string[] {
  const out = new Set<string>();
  for (const f of entry.files ?? []) {
    for (const target of importTargetsOnDisk(storedPosixPath(f), baseDir, aliases)) {
      const owner = owners.get(target);
      if (owner && owner !== entry.component_id) out.add(owner);
    }
  }
  return [...out].sort();
}

const without = (list: string[] | undefined, id: string): string[] => (list ?? []).filter((x) => x !== id);
const withId = (list: string[] | undefined, id: string): string[] => [...new Set([...(list ?? []), id])].sort();

export interface EdgePlan {
  /** `entry` with its own depends_on / depended_on_by set. */
  entry: ManifestEntry;
  /** OTHER components whose edge lists changed and must be saved. Copies; the input manifest is not modified. */
  neighbours: ManifestEntry[];
}

/**
 * For a component being adopted (not yet in `manifest`): its forward edges, plus the reverse edges of every governed component that
 * already imports one of its files. Cost: the files of the governed components, not of the repository.
 */
export function planAdoptEdges(entry: ManifestEntry, manifest: ManifestEntry[], baseDir: string): EdgePlan {
  const aliases = loadAliases(baseDir);
  const others = manifest.filter((e) => e.component_id !== INDEX_ID && e.component_id !== entry.component_id);
  const owners = ownerMap([...others, entry]);
  const touched = new Map<string, ManifestEntry>();
  const touch = (id: string): ManifestEntry | undefined => {
    const existing = touched.get(id);
    if (existing) return existing;
    const src = others.find((e) => e.component_id === id);
    if (!src) return undefined;
    const copy = { ...src };
    touched.set(id, copy);
    return copy;
  };

  const forward = forwardDependencies(entry, owners, baseDir, aliases);
  const dependedOnBy = new Set<string>();
  for (const x of others) {
    if (forwardDependencies(x, owners, baseDir, aliases).includes(entry.component_id)) {
      dependedOnBy.add(x.component_id);
      const c = touch(x.component_id);
      if (c) c.depends_on = withId(c.depends_on, entry.component_id);
    }
  }
  for (const id of forward) {
    const c = touch(id);
    if (c) c.depended_on_by = withId(c.depended_on_by, entry.component_id);
  }
  return { entry: { ...entry, depends_on: forward, depended_on_by: [...dependedOnBy].sort() }, neighbours: [...touched.values()] };
}

/**
 * For a component whose files just changed: recompute its forward edges and update the reverse list of every component that gained or
 * lost it as a dependency. Reverse edges of `entry` itself (who imports it) are unchanged by a change to its own files.
 */
export function planRefreshEdges(entry: ManifestEntry, manifest: ManifestEntry[], baseDir: string): EdgePlan {
  const others = manifest.filter((e) => e.component_id !== INDEX_ID && e.component_id !== entry.component_id);
  const owners = ownerMap([...others, entry]);
  const forward = forwardDependencies(entry, owners, baseDir);
  const after = new Set(forward);
  const neighbours: ManifestEntry[] = [];
  for (const e of others) {
    const had = (e.depended_on_by ?? []).includes(entry.component_id);
    const should = after.has(e.component_id);
    if (had === should) continue;
    neighbours.push({ ...e, depended_on_by: should ? withId(e.depended_on_by, entry.component_id) : without(e.depended_on_by, entry.component_id) });
  }
  return { entry: { ...entry, depends_on: forward }, neighbours };
}
