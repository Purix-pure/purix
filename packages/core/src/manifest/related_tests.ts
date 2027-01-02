// src/manifest/related_tests.ts
// Tests that import a source file directly, wherever they live (test/, tests/, beside it). Only direct importers: one
// integration test that reaches many files through others must not be pulled into every component.
import { readFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import { computeSyncHash } from "../state/hash.js";
import { storedPosixPath, toPosixPath } from "../platform/layout.js";
import { getLanguageProvider, languageForFile } from "../language/registry.js";
import { isTestPath } from "../verify/test_discovery.js";
import { isPythonTestPath } from "../verify/python_test_discovery.js";
import { writeManifest } from "./store.js";
import type { ManifestEntry } from "./schema.js";

const MAX_LINKED_TESTS = 5;
const INDEX_ID = "purix-codebase-index";

const isTest = (p: string): boolean => isTestPath(p) || isPythonTestPath(p);
const noExt = (p: string): string => p.replace(/\.(?:[cm]?[jt]sx?|pyi?)$/i, "");

function importsDirectly(testPath: string, source: string, target: string): boolean {
  const wanted = noExt(target);
  if (/\.pyi?$/i.test(testPath)) {
    const module = wanted.replace(/\/__init__$/, "").replace(/^src\//, "").replace(/\//g, ".");
    const names: string[] = [];
    for (const m of source.matchAll(/^[ \t]*from[ \t]+([\w.]+)[ \t]+import[ \t]+\(?([^)\n#]+)/gm)) {
      const from = m[1]!.replace(/^\.+/, "").replace(/^src\./, "");
      names.push(from, ...m[2]!.split(",").map((n) => `${from}.${n.trim().split(/\s+/)[0]}`));
    }
    for (const m of source.matchAll(/^[ \t]*import[ \t]+([\w., \t]+)/gm)) names.push(...m[1]!.split(",").map((n) => n.trim().split(/\s+/)[0]!.replace(/^src\./, "")));
    return names.includes(module);
  }
  for (const m of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](\.{1,2}\/[^"']+|\.{1,2})["']/g)) {
    const spec = noExt(posix.normalize(posix.join(posix.dirname(testPath), m[1]!)));
    if (spec === wanted || `${spec}/index` === wanted) return true;
  }
  return false;
}

function read(baseDir: string, path: string): string | null {
  try {
    return readFileSync(resolve(baseDir, path), "utf8");
  } catch {
    return null;
  }
}

export function directTestsFor(files: readonly string[], baseDir: string = process.cwd()): string[] {
  const out = new Set<string>();
  for (const file of files.map(toPosixPath)) {
    if (isTest(file)) continue;
    const language = languageForFile(file);
    const found = language ? getLanguageProvider(language)?.findRelatedTests?.([file], baseDir) : undefined;
    for (const test of (found?.tests ?? []).map(toPosixPath).sort()) {
      const source = read(baseDir, test);
      if (source !== null && importsDirectly(test, source, file)) out.add(test);
    }
  }
  return [...out];
}

export function ownedElsewhere(file: string, manifest: readonly ManifestEntry[]): boolean {
  return manifest.some((e) => e.component_id !== INDEX_ID && (e.files ?? []).some((f) => storedPosixPath(f) === toPosixPath(file)));
}

/** The first few unowned direct tests of `files`. */
export function testsToAdopt(files: readonly string[], manifest: readonly ManifestEntry[], baseDir: string): string[] {
  return directTestsFor(files, baseDir).filter((t) => !ownedElsewhere(t, manifest)).slice(0, MAX_LINKED_TESTS);
}

/** True when every path is an unowned test that directly imports a file of `entry`, so a person may be asked to link them. */
export function areLinkableTests(entry: ManifestEntry, paths: readonly string[], manifest: readonly ManifestEntry[], baseDir: string): boolean {
  return paths.length > 0 && paths.every((p) => {
    const test = toPosixPath(p);
    const source = read(baseDir, test);
    return isTest(test) && source !== null && !ownedElsewhere(test, manifest) && entry.files.some((f) => !isTest(f) && importsDirectly(test, source, toPosixPath(f)));
  });
}

/** Adds the tests to the component. Call only for a component that has not drifted: the baseline is re-hashed from disk. */
export function linkTests(entry: ManifestEntry, paths: readonly string[], baseDir: string): ManifestEntry {
  const files = [...entry.files, ...paths.map(toPosixPath)];
  const next: ManifestEntry = { ...entry, files, last_synced_hash: computeSyncHash(files.map((p) => ({ path: p, content: read(baseDir, p) ?? "" }))) };
  writeManifest(next);
  return next;
}
