// packages/core/src/cli-io/confirm.ts (moved from src/cli/confirm.ts — security/auth.ts and recovery/escalate.ts import this directly, so it must live in core, not in the cli package, or the core→cli boundary check would fail)
import { ambientEnv, purixEnv } from "../platform/env.js";
import * as readline from "node:readline";
import { stdin, stdout, stderr } from "node:process";

/**
 * SECURITY (GAPS-REPORT-2 §1): AUTO_CONFIRM used to be honored whenever
 * it was set to "1", with no restriction on where — a shell profile, a
 * base Docker image, or a CI pipeline's global environment could all
 * plausibly set a variable this common for an unrelated reason, and
 * every human-approval checkpoint in the system (TrustGate escalations,
 * drift-acceptance checkpoints, security-override justification
 * prompts) would then silently and permanently resolve to "yes."
 *
 * This mirrors the exact restriction tier.ts's PURIX_DEV_TIER override
 * already uses (see the security note on getEntitlements() there):
 * gating on NODE_ENV === "test" means a real, published `purix`
 * invocation can never trigger this path, since nothing in a real
 * user's environment sets NODE_ENV to "test" — only this repo's own
 * test files do, deliberately, around the specific test that needs it
 * (see auth.test.ts). Do NOT relax this check to "if set" again.
 *
 * Exported separately (not inlined into confirm() below) so
 * gated-confirm.ts can tag every recorded checkpoint with whether it
 * was a real human answer or this bypass — before this fix, the two
 * were permanently indistinguishable in the audit trail.
 */
export function isAutoConfirmActive(): boolean {
  return ambientEnv("NODE_ENV") === "test" && ambientEnv("AUTO_CONFIRM") === "1";
}

// ---------------------------------------------------------------------------------------------------------------------
// Prompt lock.
//
// A process whose stdin and stdout carry a protocol must never prompt. The MCP stdio server is one: its stdin is the agent's
// JSON-RPC requests and its stdout is the replies. A prompt there does two kinds of damage at once:
//   1. the question is written to stdout, in the middle of the reply stream, so the client cannot parse the next line;
//   2. the line reader attaches to the same stdin the protocol reads, so the agent's NEXT request is consumed as the "answer".
// Seen in the field: the first `purix_create` on a fresh project reached the "register you as the sole approver?" prompt, the
// agent's call timed out (-32001), and every later call (`purix_index`, then `purix_status`) timed out too.
//
// The lock is set once, by the host, before it starts talking. From then on no function in this file reads stdin or writes to
// stdout; a prompt is refused (confirm() answers "no", promptLine() answers null) and says so on stderr, where a host may log.
// Refusing is the safe answer: every caller already treats "no input" as "no". It is never treated as an approval.
// ---------------------------------------------------------------------------------------------------------------------
let promptLockReason: string | null = null;

/** Called once by a host that owns stdin/stdout (the MCP server). Idempotent; the first reason given is kept. */
export function lockPrompts(reason: string): void {
  if (promptLockReason === null) promptLockReason = reason;
}

/** True once lockPrompts() has run in this process. Callers that can skip an optional question use this to skip it quietly. */
export function promptsLocked(): boolean {
  return promptLockReason !== null;
}

/** Why prompts are locked, or null. For messages that tell the person what to do instead. */
export function promptLockedBecause(): string | null {
  return promptLockReason;
}

/** For tests only: put the process back to "may prompt". */
export function unlockPromptsForTests(): void {
  promptLockReason = null;
}

// ---------------------------------------------------------------------------------------------------------------------
// No-input mode (WP-3.3, docs/NON_INTERACTIVE.md).
//
// `--no-input` (a global flag) and PURIX_NO_INPUT=1 make every command behave as if no terminal were present, even in one.
// clig.dev: "--no-input disables prompts ... If input is missing, fail and say which flag to pass." Nothing is read from stdin,
// so bytes that happen to be waiting there (a piped "y") are never taken as an answer. It is a way to ask for LESS: it can only
// stop a question being put, never answer one, so it can never approve anything. The one thing it does not change is
// AUTO_CONFIRM, which stays the existing test-only path above.
// ---------------------------------------------------------------------------------------------------------------------
let noInputFlag = false;

/** Called once by the CLI when `--no-input` was given. Idempotent. */
export function setNoInput(): void {
  noInputFlag = true;
}

/** True when `--no-input` was given or PURIX_NO_INPUT=1 is set. */
export function noInputRequested(): boolean {
  return noInputFlag || purixEnv("PURIX_NO_INPUT") === "1";
}

/** For tests only: clear the flag. (The environment variable is read live and is cleared by the test that set it.) */
export function clearNoInputForTests(): void {
  noInputFlag = false;
}

/**
 * True when a person can be asked a question: stdin and stdout are both terminals, no host has locked prompts, and no-input mode is
 * off. Prompt sites ask this instead of testing `isTTY` themselves, so `--no-input` reaches all of them the same way.
 */
export function terminalAvailable(): boolean {
  return !noInputRequested() && promptLockReason === null && Boolean(stdin.isTTY && stdout.isTTY);
}

/** Like terminalAvailable(), for the sites that only need to read from stdin (a login code, a hidden key). */
export function stdinTerminalAvailable(): boolean {
  return !noInputRequested() && promptLockReason === null && Boolean(stdin.isTTY);
}

/**
 * The exit code for a command that cannot run because nobody can answer its question, and says so before it changes anything
 * (login, start, approve, deny, approve --register, secret migrate, connect with no agent to pick). It is 1, which is what each of
 * those sites already used, so this change moves no exit code.
 *
 * PENDING WP-3.2. The plan's code 6 (`approval_needed`) waits for PD-1 and PD-7 and is NOT defined here. When it is, this is the one
 * value to change. One kind of site does not use it: a question that was put, got no answer, and ended as "Cancelled" exits 0 today
 * (index --full, delete, create, modify, change, undo and others; the list is in docs/NON_INTERACTIVE.md). Changing those to a
 * non-zero code moves an existing exit code, so that is WP-3.2's decision and not made here.
 */
export const NO_ANSWER_EXIT_CODE = 1;

function refuseToPrompt(question: string): void {
  // stderr, never stdout: stdout may be a protocol stream.
  const why = promptLockReason ?? "no-input mode is on (--no-input or PURIX_NO_INPUT=1)";
  stderr.write(`[purix] Not asking "${question.trim().slice(0, 200)}": ${why}. Treated as "no".\n`);
}

// One process-wide line reader shared by every prompt (confirm() and the
// login prompts). Two failure modes drove this (TEST-REPORT F6/F7):
//   F6 — readline/promises' question() never settles when stdin reaches EOF
//        (CI, `</dev/null`, closed pipe), so the awaited promise hung, Node
//        drained the event loop and exited 13 ("unsettled top-level await")
//        with the repo lock still on disk.
//   F7 — a new readline interface per prompt lets the first interface
//        swallow all buffered piped input, so the second prompt saw EOF.
// Lines that arrive before anyone asks are queued; EOF resolves pending and
// future prompts with `null` so callers can fail closed.
let pipedAnswerWaitMs = 15_000;
/** Test seam only. */
export function setPipedAnswerWaitForTests(ms: number): void {
  pipedAnswerWaitMs = ms;
}

let reader: readline.Interface | null = null;
let inputEnded = false;
const lineQueue: string[] = [];
const waiters: Array<(line: string | null) => void> = [];

function ensureReader(): readline.Interface {
  if (reader) return reader;
  const rl = readline.createInterface({ input: stdin, terminal: false });
  rl.on("line", (line) => {
    const waiter = waiters.shift();
    if (waiter) waiter(line);
    else lineQueue.push(line);
    // Nobody is waiting: pause so an idle reader never keeps the process alive.
    if (waiters.length === 0) rl.pause();
  });
  rl.on("close", () => {
    inputEnded = true;
    for (const waiter of waiters.splice(0)) waiter(null);
  });
  reader = rl;
  return rl;
}

/**
 * Reads one line from stdin. Resolves `null` when stdin has ended and no
 * queued line remains — never hangs on EOF.
 */
export function readInputLine(): Promise<string | null> {
  // Locked: stdin belongs to a protocol. Never attach a reader to it. No-input mode: nobody is to be asked, so stdin is not read.
  if (promptLockReason !== null || noInputRequested()) return Promise.resolve(null);
  const queued = lineQueue.shift();
  if (queued !== undefined) return Promise.resolve(queued);
  if (inputEnded || stdin.readableEnded) return Promise.resolve(null);
  const rl = ensureReader();
  return new Promise<string | null>((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    const waiter = (line: string | null): void => {
      if (timer) clearTimeout(timer);
      resolve(line);
    };
    waiters.push(waiter);
    // A pipe that stays open and sends nothing would wait for ever. A person at a terminal is given all the time they need.
    if (!stdin.isTTY) {
      timer = setTimeout(() => {
        const at = waiters.indexOf(waiter);
        if (at >= 0) waiters.splice(at, 1);
        rl.pause();
        stderr.write("\n[purix] No answer arrived on the piped input. Use --no-input in scripts, or run in a terminal.\n");
        resolve(null);
      }, pipedAnswerWaitMs);
    }
    rl.resume();
  });
}

/** Writes `question` and reads one answer; `null` means no input was available. */
export async function promptLine(question: string): Promise<string | null> {
  if (promptLockReason !== null || noInputRequested()) {
    refuseToPrompt(question);
    return null;
  }
  stdout.write(question);
  const line = await readInputLine();
  if (line === null) stdout.write("\n");
  return line;
}

/**
 * Runs `fn`, which reads stdin by itself (a hidden key prompt in raw mode), without what it reads leaking into the shared line reader.
 * The reader stays attached to stdin for the life of the process, so it hears every byte `fn` reads too and would queue the pasted key as
 * the answer to the NEXT question. Whatever the reader queued while `fn` ran is discarded when it finishes.
 */
export async function withExclusiveStdin<T>(fn: () => Promise<T>): Promise<T> {
  const queuedBefore = lineQueue.length;
  try {
    return await fn();
  } finally {
    if (lineQueue.length > queuedBefore) lineQueue.length = queuedBefore;
  }
}

let lastConfirmHadNoInput = false;
/** True when the most recent confirm() answered "no" because nobody could answer (no terminal, closed input, or a locked prompt), not because a person said no. */
export function lastConfirmHadNoInputAvailable(): boolean {
  return lastConfirmHadNoInput;
}

/** What the "no input" note says to do instead, when the site has nothing more specific. */
const DEFAULT_INSTEAD =
  "Run the command in your own terminal. Through an agent, use the purix_create / purix_modify MCP tools and approve the pending request with `purix approve`.";

/**
 * Section 20 human checkpoint: blocks until the developer answers.
 * Defaults to "no" on anything ambiguous (empty enter, garbage input) —
 * a confirmation gate that fails closed, not open. That includes stdin
 * being closed: no input means no approval.
 *
 * `opts.instead` is what the person can do instead, said in the note written when nobody could answer. A call site that knows its
 * own alternative (a flag that pre-answers an advisory question, a command that approves a pending request) passes it; the note
 * goes to stderr, so a script's stdout stays clean.
 */
export async function confirm(message: string, opts: { instead?: string } = {}): Promise<boolean> {
  lastConfirmHadNoInput = false;
  if (isAutoConfirmActive()) return true;
  const instead = opts.instead ?? DEFAULT_INSTEAD;
  if (promptLockReason !== null) {
    lastConfirmHadNoInput = true;
    refuseToPrompt(message);
    return false;
  }
  if (noInputRequested()) {
    // Not asked at all: no question on stdout, nothing read from stdin.
    lastConfirmHadNoInput = true;
    stderr.write(
      `[purix] Not asking "${message.trim().slice(0, 200)}": no input available (--no-input or PURIX_NO_INPUT=1 is set). Treated as 'no'; nothing was changed. ${instead}\n`
    );
    return false;
  }
  const answer = await promptLine(`${message} [y/N] `);
  if (answer === null) {
    lastConfirmHadNoInput = true;
    // Said with the next step, because "treating as 'no'" alone read as the tool refusing, when nobody had been able to answer.
    // stderr (WP-3.3): it is a note about the run, not the command's result.
    stderr.write(`(no input available — treating as 'no'. This question needs a person at an interactive terminal, so nothing was changed. ${instead})\n`);
    return false;
  }
  const normalized = answer.trim().toLowerCase();
  return normalized === "y" || normalized === "yes";
}
