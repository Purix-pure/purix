// scripts/calibrate-tokens.ts
//
// WP-1.4, script half. Prints how many characters a provider really counts per token, so CHARS_PER_TOKEN (llm/context/tokens.ts, documented there as "NOT yet
// calibrated") can be replaced by measured figures. It MEASURES. It changes no constant and no core file; step 2 of WP-1.4 (committing factors as
// data and giving estimateTokens a model argument) is not part of this script.
//
//   node --import tsx scripts/calibrate-tokens.ts [--db <manifest.db>] [--samples <dir> --models <id,id>] [--min-samples 10] [--max-files 50] [--json]
//
// Two sources, kept apart in the output because they answer different questions:
//
//   1. The call log (table llm_call_log, read-only). One row per provider call with `prompt_chars` and the provider's own `input_tokens`.
//      Ratio: characters per token = prompt_chars / input_tokens, and actual over estimate = input_tokens / est_input_tokens. Grouped by provider and
//      model family. The log stores no text and no file type, so it CANNOT be split into code and prose; it is split by call type instead, which is
//      what the log knows. Limit: input_tokens includes whatever the provider adds around the text (message framing, and any schema or system
//      scaffolding it counts), so short prompts read a little lower in characters per token than the text alone would.
//
//   2. Sample files (only with --samples and ANTHROPIC_API_KEY in the environment). Each file is sent whole as one user message to Anthropic's
//      token-count endpoint, once per model in --models. Files are split by extension into code (.ts .tsx .js .jsx .mjs .cjs .py) and prose
//      (.md .txt .rst); other files are skipped and counted. Without the key this section prints "not run" and makes no call.
//      Endpoint facts come from https://platform.claude.com/docs/en/build-with-claude/token-counting and
//      https://platform.claude.com/docs/en/api/http/messages/count_tokens (read in the session that wrote this): POST
//      https://api.anthropic.com/v1/messages/count_tokens, body {model, messages}, answer {"input_tokens": n}; free, rate limited; "The token count is
//      an estimate". The page's curl example sends `Authorization: Bearer` and `anthropic-version: 2026-10-21`. The adapter in
//      packages/core/src/llm/providers.ts sends `x-api-key` and `anthropic-version: 2023-06-01` to the messages endpoint, and the versioning page
//      lists both versions as valid. The two differ, and this script has NEVER been run against the endpoint, so both are flags
//      (--auth bearer|x-api-key, --anthropic-version) with the doc's example as the default. Set them to what the first real call accepts.
//
// A group with fewer than --min-samples samples prints "not enough samples (n=...)" and no figure, as docs/BENCHMARK_PROTOCOL.md words it.
// The key is read from the environment only, sent only to the endpoint, and never printed or written.

import { DatabaseSync } from "node:sqlite";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { CHARS_PER_TOKEN } from "../packages/core/src/llm/context/tokens.ts";

export const MIN_SAMPLES_DEFAULT = 10;
export const ENDPOINT = "https://api.anthropic.com/v1/messages/count_tokens";
export const CODE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py"];
export const PROSE_EXTENSIONS = [".md", ".txt", ".rst"];
/** A sample larger than this is skipped, not truncated: a cut file would measure a different text. */
export const MAX_SAMPLE_CHARS = 200_000;

export interface CallRow {
  provider: string;
  model: string;
  call_type: string;
  prompt_chars: number;
  input_tokens: number;
  est_input_tokens: number;
  cached_input_tokens: number | null;
  status: string;
}

export interface Sample {
  path: string;
  kind: "code" | "prose";
  chars: number;
  text: string;
}

export interface Stat {
  n: number;
  enough: boolean;
  /** Sum of characters over sum of tokens. Weights long prompts more. */
  pooledCharsPerToken: number | null;
  medianCharsPerToken: number | null;
  minCharsPerToken: number | null;
  maxCharsPerToken: number | null;
  /** Sum of provider-reported tokens over sum of estimated tokens (the figure the call report calls actualOverEstimate). */
  actualOverEstimate: number | null;
}

/** The model id with a trailing date stamp removed (-20251001 or -2025-10-01); nothing else is guessed about a name. */
export function familyOf(model: string): string {
  return model.replace(/-\d{8}$/, "").replace(/-\d{4}-\d{2}-\d{2}$/, "");
}

/** Opens the database read-only. A missing file or a missing table is an error that names it, never a silent empty result. */
export function readCallLogRows(dbPath: string): { rows: CallRow[]; excluded: { providerError: number; cached: number; noSize: number } } {
  if (!existsSync(dbPath)) throw new Error(`no database at ${dbPath}`);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const has = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'llm_call_log'").get();
    if (!has) throw new Error(`${dbPath} has no llm_call_log table (no provider call has been logged there)`);
    const all = db
      .prepare("SELECT provider, model, call_type, prompt_chars, input_tokens, est_input_tokens, cached_input_tokens, status FROM llm_call_log")
      .all() as unknown as CallRow[];
    const excluded = { providerError: 0, cached: 0, noSize: 0 };
    const rows: CallRow[] = [];
    for (const r of all) {
      // "provider_error" and "timeout" never got a usable count. A row that reports cached tokens is left out because Anthropic reports those
      // outside input_tokens and the others inside it: dropping them gives one rule that is right for every provider.
      if (r.status === "provider_error" || r.status === "timeout") excluded.providerError++;
      else if (typeof r.cached_input_tokens === "number" && r.cached_input_tokens > 0) excluded.cached++;
      else if (!(r.input_tokens > 0) || !(r.prompt_chars > 0) || !(r.est_input_tokens > 0)) excluded.noSize++;
      else rows.push(r);
    }
    return { rows, excluded };
  } finally {
    db.close();
  }
}

function median(sorted: number[]): number {
  const m = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[m]! : (sorted[m - 1]! + sorted[m]!) / 2;
}

export function statOf(pairs: { chars: number; tokens: number; est?: number }[], minSamples: number): Stat {
  const n = pairs.length;
  if (n < minSamples || n === 0) {
    return { n, enough: false, pooledCharsPerToken: null, medianCharsPerToken: null, minCharsPerToken: null, maxCharsPerToken: null, actualOverEstimate: null };
  }
  const per = pairs.map((p) => p.chars / p.tokens).sort((a, b) => a - b);
  const chars = pairs.reduce((a, p) => a + p.chars, 0);
  const tokens = pairs.reduce((a, p) => a + p.tokens, 0);
  const withEst = pairs.filter((p) => typeof p.est === "number");
  const estTotal = withEst.reduce((a, p) => a + (p.est as number), 0);
  const tokWithEst = withEst.reduce((a, p) => a + p.tokens, 0);
  return {
    n,
    enough: true,
    pooledCharsPerToken: chars / tokens,
    medianCharsPerToken: median(per),
    minCharsPerToken: per[0]!,
    maxCharsPerToken: per[per.length - 1]!,
    actualOverEstimate: withEst.length === n && estTotal > 0 ? tokWithEst / estTotal : null,
  };
}

export interface CallLogGroup {
  provider: string;
  family: string;
  callType: string;
  stat: Stat;
}

/** Per provider, model family and call type. Sorted so output is stable. */
export function summarizeCallLog(rows: CallRow[], minSamples: number): CallLogGroup[] {
  const groups = new Map<string, CallRow[]>();
  for (const r of rows) {
    const key = [r.provider, familyOf(r.model), r.call_type].join("\u0000");
    const g = groups.get(key);
    if (g) g.push(r);
    else groups.set(key, [r]);
  }
  return [...groups.entries()]
    .map(([key, g]) => {
      const [provider, family, callType] = key.split("\u0000") as [string, string, string];
      return { provider, family, callType, stat: statOf(g.map((r) => ({ chars: r.prompt_chars, tokens: r.input_tokens, est: r.est_input_tokens })), minSamples) };
    })
    .sort((a, b) => a.provider.localeCompare(b.provider) || a.family.localeCompare(b.family) || a.callType.localeCompare(b.callType));
}

export function kindOfFile(path: string): "code" | "prose" | null {
  const ext = extname(path).toLowerCase();
  if (CODE_EXTENSIONS.includes(ext)) return "code";
  if (PROSE_EXTENSIONS.includes(ext)) return "prose";
  return null;
}

/** Reads sample files from a directory, walking every subfolder in name order and skipping node_modules and dot folders. */
export function collectSamples(dir: string, maxPerKind: number): { samples: Sample[]; skipped: { otherType: number; empty: number; tooLarge: number; overLimit: number } } {
  const skipped = { otherType: 0, empty: 0, tooLarge: 0, overLimit: 0 };
  const samples: Sample[] = [];
  const counts = { code: 0, prose: 0 };
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) {
        walk(p);
        continue;
      }
      const kind = kindOfFile(p);
      if (kind === null) {
        skipped.otherType++;
        continue;
      }
      const text = readFileSync(p, "utf8");
      if (text.length === 0) skipped.empty++;
      else if (text.length > MAX_SAMPLE_CHARS) skipped.tooLarge++;
      else if (counts[kind] >= maxPerKind) skipped.overLimit++;
      else {
        counts[kind]++;
        samples.push({ path: p, kind, chars: text.length, text });
      }
    }
  };
  walk(dir);
  return { samples, skipped };
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ status: number; json(): Promise<unknown>; text(): Promise<string> }>;

export interface CountOptions {
  key: string;
  auth: "bearer" | "x-api-key";
  version: string;
}

/** One call to the count endpoint. Returns the token count, or an error text that never contains the key. */
export async function countTokens(fetchFn: FetchLike, opts: CountOptions, model: string, text: string): Promise<{ ok: true; tokens: number } | { ok: false; error: string }> {
  const headers: Record<string, string> = { "Content-Type": "application/json", "anthropic-version": opts.version };
  if (opts.auth === "bearer") headers.Authorization = `Bearer ${opts.key}`;
  else headers["x-api-key"] = opts.key;
  let res;
  try {
    res = await fetchFn(ENDPOINT, { method: "POST", headers, body: JSON.stringify({ model, messages: [{ role: "user", content: text }] }) });
  } catch (err) {
    return { ok: false, error: `request failed: ${scrub(err instanceof Error ? err.message : String(err), opts.key)}` };
  }
  if (res.status !== 200) {
    let detail = "";
    try {
      detail = scrub((await res.text()).slice(0, 300), opts.key);
    } catch {
      /* no body */
    }
    return { ok: false, error: `HTTP ${res.status}${detail ? `: ${detail}` : ""}` };
  }
  try {
    const body = (await res.json()) as { input_tokens?: unknown };
    if (typeof body.input_tokens !== "number" || !Number.isFinite(body.input_tokens) || body.input_tokens <= 0) return { ok: false, error: "the answer has no positive input_tokens number" };
    return { ok: true, tokens: body.input_tokens };
  } catch {
    return { ok: false, error: "the answer is not JSON" };
  }
}

function scrub(s: string, key: string): string {
  return key.length > 0 ? s.split(key).join("[key]") : s;
}

export interface SampleGroup {
  model: string;
  kind: "code" | "prose";
  stat: Stat;
}
export interface SampleResult {
  state: "ran" | "not_run";
  reason?: string;
  groups: SampleGroup[];
  errors: { model: string; error: string }[];
  files: number;
}

/** Counts every sample for every model. After the first failure for a model, that model is dropped: a wrong header or a bad model id would otherwise repeat for every file. */
export async function measureSamples(fetchFn: FetchLike, opts: CountOptions, models: string[], samples: Sample[], minSamples: number): Promise<SampleResult> {
  const errors: { model: string; error: string }[] = [];
  const groups: SampleGroup[] = [];
  for (const model of models) {
    const per: Record<"code" | "prose", { chars: number; tokens: number }[]> = { code: [], prose: [] };
    for (const s of samples) {
      const r = await countTokens(fetchFn, opts, model, s.text);
      if (!r.ok) {
        errors.push({ model, error: r.error });
        break;
      }
      per[s.kind].push({ chars: s.chars, tokens: r.tokens });
    }
    for (const kind of ["code", "prose"] as const) groups.push({ model, kind, stat: statOf(per[kind], minSamples) });
  }
  return { state: "ran", groups, errors, files: samples.length };
}

const num = (v: number | null, digits = 2): string => (v === null ? "-" : v.toFixed(digits));

export function formatReport(input: {
  dbPath: string | null;
  callLog: { groups: CallLogGroup[]; excluded: { providerError: number; cached: number; noSize: number }; total: number } | { error: string };
  samples: SampleResult | { state: "off"; reason: string };
  samplesSkipped?: { otherType: number; empty: number; tooLarge: number; overLimit: number };
  minSamples: number;
}): string {
  const out: string[] = [];
  out.push("# Token calibration (measurements only; nothing in core is changed)");
  out.push("");
  out.push(`Current constant: CHARS_PER_TOKEN = ${CHARS_PER_TOKEN} (llm/context/tokens.ts). Characters per token is what that constant means; a larger figure means fewer tokens for the same text.`);
  out.push(`A group with fewer than ${input.minSamples} samples prints "not enough samples" and no figure.`);
  out.push("");
  out.push("## 1. Provider-reported usage from the call log");
  out.push("");
  if ("error" in input.callLog) {
    out.push(`Not read: ${input.callLog.error}`);
  } else {
    const c = input.callLog;
    out.push(`Database: ${input.dbPath}. Rows used: ${c.total}. Left out: ${c.excluded.providerError} with no usable count (provider_error or timeout), ${c.excluded.cached} that report cached tokens (reported outside or inside input_tokens depending on the provider), ${c.excluded.noSize} with a zero size or count.`);
    out.push("The log holds no text and no file type, so it cannot be split into code and prose. It is split by call type. Prompt sizes include scaffolding the provider also counts, so short prompts read a little low.");
    out.push("");
    if (c.groups.length === 0) out.push("No rows to summarize.");
    else {
      out.push("| Provider | Model family | Call type | Samples | Chars per token (pooled) | Chars per token (median, min to max) | Actual over estimate |");
      out.push("|---|---|---|---:|---:|---|---:|");
      for (const g of c.groups) {
        if (!g.stat.enough) out.push(`| ${g.provider} | ${g.family} | ${g.callType} | ${g.stat.n} | not enough samples | not enough samples | not enough samples |`);
        else out.push(`| ${g.provider} | ${g.family} | ${g.callType} | ${g.stat.n} | ${num(g.stat.pooledCharsPerToken)} | ${num(g.stat.medianCharsPerToken)} (${num(g.stat.minCharsPerToken)} to ${num(g.stat.maxCharsPerToken)}) | ${num(g.stat.actualOverEstimate, 3)} |`);
      }
    }
  }
  out.push("");
  out.push("## 2. Anthropic token-count endpoint on sample files, split by code and prose");
  out.push("");
  if (input.samples.state === "off" || input.samples.state === "not_run") {
    out.push(`Not run: ${input.samples.reason}`);
  } else {
    const s = input.samples;
    const k = input.samplesSkipped;
    out.push(`Files counted per model: up to ${s.files}.${k ? ` Skipped: ${k.otherType} other file types, ${k.empty} empty, ${k.tooLarge} over ${MAX_SAMPLE_CHARS} characters, ${k.overLimit} over the per-kind file limit.` : ""} The count is an estimate by Anthropic's own wording, and includes a few tokens of message framing.`);
    out.push("");
    out.push("| Model | Kind | Samples | Chars per token (pooled) | Chars per token (median, min to max) |");
    out.push("|---|---|---:|---:|---|");
    for (const g of s.groups) {
      if (!g.stat.enough) out.push(`| ${g.model} | ${g.kind} | ${g.stat.n} | not enough samples | not enough samples |`);
      else out.push(`| ${g.model} | ${g.kind} | ${g.stat.n} | ${num(g.stat.pooledCharsPerToken)} | ${num(g.stat.medianCharsPerToken)} (${num(g.stat.minCharsPerToken)} to ${num(g.stat.maxCharsPerToken)}) |`);
    }
    for (const e of s.errors) out.push("", `Stopped counting for ${e.model}: ${e.error}`);
  }
  out.push("");
  return out.join("\n");
}

export async function main(
  argv: string[],
  env: Record<string, string | undefined>,
  fetchFn: FetchLike,
  write: (s: string) => void = (s) => process.stdout.write(s),
  defaultDb: () => string = () => {
    throw new Error("--db is required");
  },
): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        db: { type: "string" },
        samples: { type: "string" },
        models: { type: "string" },
        "min-samples": { type: "string", default: String(MIN_SAMPLES_DEFAULT) },
        "max-files": { type: "string", default: "50" },
        auth: { type: "string", default: "bearer" },
        "anthropic-version": { type: "string", default: "2026-10-21" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", default: false },
      },
      strict: true,
    }));
  } catch (err) {
    process.stderr.write(`calibrate-tokens: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (values.help) {
    write("Usage: node --import tsx scripts/calibrate-tokens.ts [--db <manifest.db>] [--samples <dir> --models <id,id>] [--min-samples 10] [--max-files 50] [--auth bearer|x-api-key] [--anthropic-version <v>] [--json]\n");
    return 0;
  }
  const bad = (m: string): number => {
    process.stderr.write(`calibrate-tokens: ${m}\n`);
    return 2;
  };
  const minSamples = Number(values["min-samples"]);
  const maxFiles = Number(values["max-files"]);
  if (!Number.isInteger(minSamples) || minSamples < 1) return bad("--min-samples must be a whole number of at least 1");
  if (!Number.isInteger(maxFiles) || maxFiles < 1) return bad("--max-files must be a whole number of at least 1");
  if (values.auth !== "bearer" && values.auth !== "x-api-key") return bad("--auth must be bearer or x-api-key");
  if (values.samples !== undefined && !values.models) return bad("--samples needs --models (model ids to count with); no default is assumed");

  let dbPath: string | null = null;
  let callLog: Parameters<typeof formatReport>[0]["callLog"];
  try {
    dbPath = values.db ?? defaultDb();
    const { rows, excluded } = readCallLogRows(dbPath);
    callLog = { groups: summarizeCallLog(rows, minSamples), excluded, total: rows.length };
  } catch (err) {
    callLog = { error: err instanceof Error ? err.message : String(err) };
  }

  let samples: Parameters<typeof formatReport>[0]["samples"];
  let samplesSkipped: Parameters<typeof formatReport>[0]["samplesSkipped"];
  const key = env.ANTHROPIC_API_KEY;
  if (values.samples === undefined) {
    samples = { state: "off", reason: "no --samples directory was given." };
  } else if (!key) {
    samples = { state: "off", reason: "ANTHROPIC_API_KEY is not set in the environment, so no call was made." };
  } else {
    let collected;
    try {
      collected = collectSamples(values.samples, maxFiles);
    } catch (err) {
      return bad(`cannot read the samples directory: ${err instanceof Error ? err.message : String(err)}`);
    }
    samplesSkipped = collected.skipped;
    const models = values.models!.split(",").map((m) => m.trim()).filter(Boolean);
    samples = await measureSamples(fetchFn, { key, auth: values.auth, version: values["anthropic-version"]! }, models, collected.samples, minSamples);
  }

  if (values.json) write(`${JSON.stringify({ dbPath, callLog, samples, samplesSkipped, minSamples }, null, 2)}\n`);
  else write(formatReport({ dbPath, callLog, samples, samplesSkipped, minSamples }));
  return "error" in callLog && samples.state !== "ran" ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { storeDirectory } = await import("../packages/core/src/manifest/store.ts");
  const fetchFn: FetchLike = (url, init) => fetch(url, init) as ReturnType<FetchLike>;
  process.exitCode = await main(process.argv.slice(2), process.env, fetchFn, undefined, () => join(storeDirectory(), "manifest.db"));
}
