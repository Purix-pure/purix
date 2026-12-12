// src/verify/intent_scope.ts
//
// S2.11 remainder (master plan, round 3, session G): compare the files a change touches with what the person asked for.
// Deterministic word matching only. A model never decides here: it would be judging its own work.
//
// The rule: a touched file that is NOT one of the component's own files (nor a test of one) is "explained" when a word from the intent
// matches a word in its path, or a word in an identifier on a line that changed in it. Otherwise it is "unexplained" and the result says
// so as a note. The component's own files are never judged: the person or the resolver already chose that component for this intent.
//
// What this does not do: it does not read meaning. "Raise the limit" and a change to `auth/session.ts` that renames `limit` would be
// "explained" by the identifier. A synonym ("cap" for "limit") is not matched. Both are false answers a person sees as a note, not a
// block, and the stop below is off until a project turns it on. No threshold here: matching is yes or no, so no number was invented.
import { isTestPath } from "./test_discovery.js";
import { isPythonTestPath } from "./python_test_discovery.js";

export interface IntentFile {
  path: string;
  before: string | null;
  after: string | null;
}

export interface IntentScopeInput {
  intent: string;
  files: IntentFile[];
  componentFiles: string[];
}

export interface IntentScopeResult {
  /** Touched files outside the component whose path or changed identifiers share no word with the intent. */
  unexplained: string[];
  /** Touched files outside the component that do share a word. */
  explained: string[];
  /** True when the intent had no usable word, so nothing could be compared and nothing is flagged. */
  notJudged: boolean;
}

const STOP = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "when", "make", "add", "fix", "use", "all", "any", "but", "not", "are", "was",
  "has", "have", "its", "our", "out", "new", "old", "set", "get", "let", "now", "also", "just", "should", "would", "could", "please", "change",
  "update", "modify", "file", "files", "code", "function", "value", "instead", "so", "to", "in", "of", "on", "an", "is", "it", "be", "by", "at",
]);

const norm = (p: string): string => p.replace(/\\/g, "/").replace(/^\.\//, "");

/** Lowercase words of 3+ letters from camelCase, snake_case, kebab-case, dotted and slashed text; singular forms added for a trailing "s". */
export function intentWords(text: string): Set<string> {
  const out = new Set<string>();
  const spaced = text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  for (const raw of spaced.split(/[^A-Za-z0-9]+/)) {
    const w = raw.toLowerCase();
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
    out.add(w);
    if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) out.add(w.slice(0, -1));
  }
  return out;
}

function stemOf(p: string): string {
  const base = p.slice(p.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
  return base.replace(/\.(test|spec)$/, "").replace(/^test_/, "").replace(/_test$/, "").replace(/[-_]test$/, "");
}

/** The lines that differ between before and after, as sets (a moved line is not a change). */
function changedLines(before: string | null, after: string | null): string[] {
  const a = new Set((before ?? "").split("\n"));
  const b = new Set((after ?? "").split("\n"));
  return [...[...a].filter((l) => !b.has(l)), ...[...b].filter((l) => !a.has(l))];
}

export function compareIntentToFiles(input: IntentScopeInput): IntentScopeResult {
  const words = intentWords(input.intent);
  if (words.size === 0) return { unexplained: [], explained: [], notJudged: true };
  const own = new Set(input.componentFiles.map(norm));
  const stems = new Set(input.componentFiles.map((p) => stemOf(norm(p))));
  const unexplained: string[] = [];
  const explained: string[] = [];
  for (const f of input.files) {
    if (f.before === f.after) continue;
    const p = norm(f.path);
    if (own.has(p)) continue;
    if ((isTestPath(p) || isPythonTestPath(p)) && stems.has(stemOf(p))) continue;
    const pathWords = intentWords(p);
    const lineWords = intentWords(changedLines(f.before, f.after).join("\n"));
    const hit = [...pathWords, ...lineWords].some((w) => words.has(w));
    (hit ? explained : unexplained).push(p);
  }
  return { unexplained, explained, notJudged: false };
}

/** Note lines in the same shape as the other review notes. Empty when there is nothing to say. */
export function formatIntentScope(r: IntentScopeResult): string[] {
  return r.unexplained.map(
    (p) => `    [intent_scope] ${p}: no word in your request matches this file's path or what changed in it (word match only; a synonym is not matched). Check it belongs in this change.`
  );
}

/** The one setting behind the human stop, `scope_stop_on_surprise` in the project's config. Off unless it is exactly true. */
export function surpriseStopEnabled(value: unknown): boolean {
  return value === true || value === "true";
}

/** Raises a decision to "a person must approve" when the stop is on and a file is unexplained. Never lowers an abort. */
export function holdForUnexplainedFiles<T extends { action: "auto_commit" | "human_confirm" | "abort"; reason: string }>(decision: T, unexplained: string[], stopOn: boolean): T {
  if (!stopOn || unexplained.length === 0 || decision.action === "abort") return decision;
  const lead = `the change touches ${unexplained.length} file${unexplained.length === 1 ? "" : "s"} the request does not mention (${unexplained.slice(0, 3).join(", ")}${unexplained.length > 3 ? ", ..." : ""}); the project asked for a person to approve that`;
  return { ...decision, action: "human_confirm", reason: decision.action === "human_confirm" ? `${lead}; also: ${decision.reason}` : lead };
}
