// src/platform/spawn_sync.ts
//
// Runtime migration (ADR-048 / ADR-040): Bun's global `spawnSync` had one
// call shape used identically at all four of its call sites in this
// codebase — sandbox/sandbox_exec.ts, verify/verify.ts, verify/idiom.ts,
// security/deps_audit.ts — command as a single string array, options as
// { cwd?, env?, stdout: "pipe", stderr: "pipe" }, result read back as
// { exitCode, stdout, stderr } with stdout/stderr exposing .toString().
//
// Node's node:child_process.spawnSync has a different shape: command and
// args are separate parameters, and the result uses `status` (not
// `exitCode`) plus Buffer stdout/stderr. Rather than hand-adapt that
// difference at four separate call sites — which is exactly the kind of
// drift that leaves one call site handling a null exit code differently
// from another — this is the one place that shape translation happens.
// Every call site below keeps calling `spawnSync(commandArray, opts)` and
// reading `.exitCode` / `.stdout.toString()` / `.stderr.toString()`
// exactly as before; only the import path changes.
import crossSpawn from "cross-spawn";

// ---------------------------------------------------------------------------------------------------------------------
// A1 shared rail: one table of time and output budgets for every child process.
//
// Before this, spawnSync set no `timeout`, no `killSignal` and no `maxBuffer` (research 02 §1.1, §1.2; reproduced on the
// current code): a child that never ends was waited on for as long as it ran, and output over Node's default 1 MiB came back
// as `exitCode: null` with the output dropped and an ENOBUFS message, which every caller then read as "binary not found".
//
// Tiers follow research 02 section 7: T0 hook lookup, T1 secret scan / security gate / parse check, T2 selected tests and
// incremental compile, T3 dependents cascade and full affected tests, T4 merge queue and scheduled scans.
//
// PROVISIONAL NUMBERS. `targetMs` is the research's target. `deadlineMs` is the hard stop and is MY CHOICE, not a measurement:
// research 02 section 1.1 says to replace it with three times the project's measured P95 once there is timing data. Nothing
// here has been measured on a real project. Do not quote these as evidence-backed limits.
// ---------------------------------------------------------------------------------------------------------------------
export type SpawnTier = "T0" | "T1" | "T2" | "T3" | "T4";

export interface TierBudget {
  /** The tier's published target, for reporting only. Never enforced. */
  readonly targetMs: number | null;
  /** Hard stop. The child is killed and the call reports `stopped: "timeout"`. */
  readonly deadlineMs: number;
  /** Hard cap on captured stdout or stderr, each. Above it the call reports `stopped: "output_limit"`. */
  readonly maxOutputBytes: number;
}

const ONE_MIB = 1024 * 1024;

export const TIER_BUDGETS: Readonly<Record<SpawnTier, TierBudget>> = Object.freeze({
  T0: Object.freeze({ targetMs: 100, deadlineMs: 1_000, maxOutputBytes: ONE_MIB }),
  T1: Object.freeze({ targetMs: 2_000, deadlineMs: 10_000, maxOutputBytes: ONE_MIB }),
  T2: Object.freeze({ targetMs: 10_000, deadlineMs: 120_000, maxOutputBytes: ONE_MIB }),
  T3: Object.freeze({ targetMs: null, deadlineMs: 600_000, maxOutputBytes: ONE_MIB }),
  T4: Object.freeze({ targetMs: null, deadlineMs: 3_600_000, maxOutputBytes: ONE_MIB }),
});

/**
 * The tier a call gets when it names none. T3, the loosest interactive tier, so an existing caller is only ever stopped by a
 * run that goes past ten minutes. This is the one deliberate behaviour change in A1: before, no run was ever stopped.
 */
export const DEFAULT_SPAWN_TIER: SpawnTier = "T3";

export interface SpawnSyncOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdout?: "pipe";
  stderr?: "pipe";
  /** Budget row to use. Default: DEFAULT_SPAWN_TIER. */
  tier?: SpawnTier;
  /** Overrides the tier's deadline for this call. Must be a positive finite number, else the tier's value is used. */
  deadlineMs?: number;
  /** Overrides the tier's output cap (per stream) for this call. Must be a positive finite number, else the tier's value is used. */
  maxOutputBytes?: number;
  /**
   * S3.4 / F1: when the call is stopped (deadline or output cap), take down the child's WHOLE process tree, not only the child.
   * Off by default because it runs the command under a small supervisor process (about one extra Node start, tens of ms), which a
   * cheap probe such as `tool --version` should not pay. The places that run code under test turn it on (sandbox_exec.ts).
   */
  treeKill?: boolean;
  /** Text written to the child's stdin. Not used with `treeKill`. */
  input?: string;
}

/**
 * Why a call ended without a normal exit, when this wrapper can tell. Absent on a normal exit, including a non-zero one.
 * Every value here is an infrastructure result (verify/outcome.ts infrastructureKindOfStop), never a failure of the code under test.
 */
export type SpawnStop = "timeout" | "output_limit" | "resource_limit" | "not_found" | "spawn_error" | "signal";

export interface SpawnSyncResult {
  exitCode: number | null;
  stdout: { toString(): string };
  stderr: { toString(): string };
  /** Set when the call ended abnormally (see SpawnStop). Optional, so a caller written before this field existed is unaffected. */
  stopped?: SpawnStop;
  /** The signal that ended the child, set with `stopped: "signal"` (for example "SIGKILL"). */
  signal?: string;
  /** Wall-clock time the call took, in milliseconds. */
  durationMs?: number;
}

function positive(n: number | undefined): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

/** The budget a call will run under: tier row, with a valid per-call override winning over it. Exported so tests can read it. */
export function resolveSpawnBudget(opts: Pick<SpawnSyncOptions, "tier" | "deadlineMs" | "maxOutputBytes"> = {}): { tier: SpawnTier; deadlineMs: number; maxOutputBytes: number } {
  const tier = opts.tier && opts.tier in TIER_BUDGETS ? opts.tier : DEFAULT_SPAWN_TIER;
  const row = TIER_BUDGETS[tier];
  return {
    tier,
    deadlineMs: positive(opts.deadlineMs) ? opts.deadlineMs : row.deadlineMs,
    maxOutputBytes: positive(opts.maxOutputBytes) ? Math.floor(opts.maxOutputBytes) : row.maxOutputBytes,
  };
}

/** Maps a spawn error's code onto SpawnStop. Exported for tests. */
export function stopFromErrorCode(code: string | undefined): SpawnStop {
  if (code === "ETIMEDOUT") return "timeout";
  if (code === "ENOBUFS") return "output_limit";
  if (code === "ENOENT") return "not_found";
  // The machine, not the command, ran out of something (file handles, memory, process slots).
  if (code === "EMFILE" || code === "ENFILE" || code === "ENOMEM" || code === "EAGAIN") return "resource_limit";
  return "spawn_error";
}

/**
 * The supervisor: a few lines of Node run with `node -e`, the same way repo_lock.ts runs its heartbeat worker, so there is no
 * extra file to ship. It reads {bin, args, cwd, env, deadlineMs, maxOutputBytes} from stdin, starts the real command in its own
 * process group (POSIX) and enforces the deadline and the output cap asynchronously, so on a stop it can kill the whole tree:
 *   POSIX    process.kill(-pid, "SIGKILL") signals the group the child leads (it was started detached, so it leads one).
 *   Windows  `taskkill /pid <pid> /T /F` walks the child tree. It must run while the child is still alive: taskkill cannot find
 *            the descendants of a process that already exited. That holds here because the kill is issued on the deadline.
 * This is the approach execa's `killDescendants` takes. It prints ONE JSON line: exit code, signal, stop reason, base64 output.
 */
const SUPERVISOR_SOURCE = `
const { spawn, spawnSync } = require("node:child_process");
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => { input += d; });
process.stdin.on("end", () => {
  const p = JSON.parse(input);
  const win = process.platform === "win32";
  const out = [], err = [];
  let outN = 0, errN = 0, stopped, message, finished = false, child;
  const emit = (o) => {
    if (finished) return;
    finished = true;
    o.stdout = Buffer.concat(out).toString("base64");
    o.stderr = Buffer.concat(err).toString("base64");
    const so = process.stdout;
    so.write(JSON.stringify(o) + "\\n", () => process.exit(0));
  };
  const killTree = () => {
    if (!child || child.pid === undefined) return;
    try {
      if (win) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      else process.kill(-child.pid, "SIGKILL");
    } catch (e) { /* the group is already gone */ }
    try { child.kill("SIGKILL"); } catch (e) { /* already gone */ }
  };
  try {
    child = spawn(p.bin, p.args, { cwd: p.cwd, env: p.env, stdio: ["ignore", "pipe", "pipe"], detached: !win, windowsHide: true, shell: false, windowsVerbatimArguments: p.verbatim === true });
  } catch (e) {
    return emit({ exitCode: null, code: e && e.code, message: String(e && e.message) });
  }
  const stop = (why, msg) => { if (stopped) return; stopped = why; message = msg; killTree(); setTimeout(() => emit({ exitCode: null, stopped, message }), 2000).unref(); };
  const timer = setTimeout(() => stop("timeout", "deadline of " + p.deadlineMs + " ms passed; the process tree was killed"), p.deadlineMs);
  child.stdout.on("data", (b) => { outN += b.length; if (outN > p.maxOutputBytes) stop("output_limit", "output passed " + p.maxOutputBytes + " bytes; the process tree was killed"); else out.push(b); });
  child.stderr.on("data", (b) => { errN += b.length; if (errN > p.maxOutputBytes) stop("output_limit", "output passed " + p.maxOutputBytes + " bytes; the process tree was killed"); else err.push(b); });
  child.on("error", (e) => { clearTimeout(timer); emit({ exitCode: null, code: e && e.code, message: String(e && e.message) }); });
  child.on("close", (code, signal) => {
    clearTimeout(timer);
    if (stopped) emit({ exitCode: null, stopped, message });
    else emit({ exitCode: code, signal: signal || undefined });
  });
});
`;

interface SupervisorReply {
  exitCode: number | null;
  signal?: string;
  stopped?: SpawnStop;
  code?: string;
  message?: string;
  stdout?: string;
  stderr?: string;
}

/** The result of running `bin args` under the supervisor. Same shape as the plain path, so no caller can tell the two apart. */
function spawnSupervised(bin: string, args: string[], opts: SpawnSyncOptions, budget: { deadlineMs: number; maxOutputBytes: number }, started: number): SpawnSyncResult {
  // On Windows a bare `npm` or `pnpm` is a .cmd shim that must be run through cmd.exe. cross-spawn already knows how to resolve
  // that; its parser is reused so the supervised path starts exactly what the plain path would have started.
  let realBin = bin;
  let realArgs = args;
  let verbatim = false;
  const parse = (crossSpawn as unknown as { _parse?: (c: string, a: string[], o: object) => { command: string; args: string[]; options?: { windowsVerbatimArguments?: boolean } } })._parse;
  if (process.platform === "win32" && typeof parse === "function") {
    const parsed = parse(bin, args, { cwd: opts.cwd, env: opts.env });
    realBin = parsed.command;
    realArgs = parsed.args;
    verbatim = parsed.options?.windowsVerbatimArguments === true;
  }
  const payload = JSON.stringify({ bin: realBin, args: realArgs, cwd: opts.cwd, env: opts.env, deadlineMs: budget.deadlineMs, maxOutputBytes: budget.maxOutputBytes, verbatim });
  const grace = 5_000; // the supervisor kills at the deadline itself; this outer limit only catches a supervisor that hangs
  const outer = crossSpawn.sync(process.execPath, ["-e", SUPERVISOR_SOURCE], {
    input: Buffer.from(payload, "utf-8"),
    encoding: "buffer",
    timeout: budget.deadlineMs + grace,
    killSignal: "SIGKILL",
    maxBuffer: Math.ceil((budget.maxOutputBytes * 2 * 4) / 3) + 1024 * 1024,
  });
  const durationMs = Date.now() - started;
  const empty = { toString: () => "" };
  let reply: SupervisorReply | null = null;
  try {
    const line = (outer.stdout ?? Buffer.alloc(0)).toString("utf-8").trim().split("\n").pop() ?? "";
    reply = JSON.parse(line) as SupervisorReply;
  } catch {
    reply = null;
  }
  if (!reply) {
    const code = (outer.error as NodeJS.ErrnoException | undefined)?.code;
    return { exitCode: null, stdout: empty, stderr: { toString: () => String(outer.error?.message ?? "the process supervisor returned no result") }, stopped: stopFromErrorCode(code), durationMs };
  }
  if (reply.stopped === "timeout" || reply.stopped === "output_limit") {
    return { exitCode: null, stdout: empty, stderr: { toString: () => reply?.message ?? "" }, stopped: reply.stopped, durationMs };
  }
  if (reply.code !== undefined || (reply.exitCode === null && reply.signal === undefined)) {
    return { exitCode: null, stdout: empty, stderr: { toString: () => reply?.message ?? "" }, stopped: stopFromErrorCode(reply.code), durationMs };
  }
  const so = Buffer.from(reply.stdout ?? "", "base64");
  const se = Buffer.from(reply.stderr ?? "", "base64");
  const signalled = reply.exitCode === null && typeof reply.signal === "string";
  return {
    exitCode: reply.exitCode,
    stdout: { toString: () => so.toString("utf-8") },
    stderr: { toString: () => se.toString("utf-8") },
    ...(signalled ? { stopped: "signal" as const, signal: reply.signal as string } : {}),
    durationMs,
  };
}

/**
 * `command` is the full argv, e.g. ["bwrap", "--ro-bind", ...] or
 * ["npm", "audit", "--json"] — command[0] is the binary, the rest are
 * its arguments, matching how every existing call site already builds
 * this array for Bun's API.
 *
 * A missing binary (ENOENT) does not throw here — it comes back as
 * exitCode: null with empty stdout/stderr, the same shape Bun returns
 * for a failed spawn, so `hasBinary()` in sandbox_exec.ts (which checks
 * `.exitCode === 0`) keeps working unmodified.
 *
 * Every call now runs under a deadline and an output cap from TIER_BUDGETS. When one is hit the shape is unchanged
 * (exitCode: null, empty stdout, the error text on stderr) and `stopped` says which it was, so a caller that cares can tell a
 * timeout or an overflow from a missing binary. Known limit of the plain path: this is a synchronous call, so on a timeout only the
 * direct child is killed; a grandchild it started may outlive it. `treeKill: true` closes that (S3.4): the call keeps its
 * synchronous shape but runs the command under an async supervisor that kills the whole tree on a stop. Not run on Windows yet.
 */
export function spawnSync(command: string[], opts: SpawnSyncOptions = {}): SpawnSyncResult {
  const [bin, ...args] = command;
  if (!bin) {
    return { exitCode: null, stdout: { toString: () => "" }, stderr: { toString: () => "" }, stopped: "spawn_error", durationMs: 0 };
  }
  const budget = resolveSpawnBudget(opts);
  const started = Date.now();
  if (opts.treeKill === true) return spawnSupervised(bin, args, opts, budget, started);
  const result = crossSpawn.sync(bin, args, {
    cwd: opts.cwd,
    env: opts.env,
    ...(opts.input !== undefined ? { input: Buffer.from(opts.input, "utf-8") } : {}),
    encoding: "buffer",
    timeout: budget.deadlineMs,
    killSignal: "SIGKILL",
    maxBuffer: budget.maxOutputBytes,
  });
  const durationMs = Date.now() - started;
  if (result.error) {
    return {
      exitCode: null,
      stdout: { toString: () => "" },
      stderr: { toString: () => String(result.error?.message ?? "") },
      stopped: stopFromErrorCode((result.error as NodeJS.ErrnoException).code),
      durationMs,
    };
  }
  // N3 (F02-03 remainder): a child that a signal ended (kill -9, an out-of-memory kill) has no exit status and Node reports no `error`,
  // so it used to look like an ordinary failing exit with nothing to read. The deadline and the output cap also kill with a signal, but
  // those come back through `result.error` above and are labelled there.
  const signalled = result.status === null && typeof result.signal === "string";
  return {
    exitCode: result.status,
    stdout: { toString: () => (result.stdout ?? Buffer.alloc(0)).toString("utf-8") },
    stderr: { toString: () => (result.stderr ?? Buffer.alloc(0)).toString("utf-8") },
    ...(signalled ? { stopped: "signal" as const, signal: result.signal as string } : {}),
    durationMs,
  };
}
