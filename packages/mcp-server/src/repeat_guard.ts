// packages/mcp-server/src/repeat_guard.ts
//
// An agent that gets an answer it does not know what to do with tends to ask the same question again. Over MCP that was
// expensive: a dry run is a full build (model calls, a repair attempt, the project's tests) and nothing remembered the
// answer, so ten identical previews were ten full builds, capped only by the per-session count of gated actions. A decline
// given in the agent's own window was not remembered either, so the agent asked again and the person was asked again.
//
// This is the one place that remembers, for one server process (one agent session):
//   - a finished dry-run preview, so the same request on the same files is answered from memory (no model call, no tests);
//   - a decline, so the same request is not put to the person again for a while;
//   - how many times the identical request has been made, so a loop ends with a plain "stop" the agent can act on.
//
// What "the same request" means is decided by the caller's key. For purix_modify it is core's computeRequestKey (component,
// normalized instruction, hash of the files as they are NOW), so any change to the files, by Purix or by anyone else, makes
// it a new request and the remembered preview is never served for code that has moved on.
//
// Memory only, on purpose: it lives and dies with the server process. A person's approval requests are stored on disk by
// core's approvals module and are answered from there; this file does not touch them.
import { computeRequestKey } from "@purix/core/state/idempotency";
import { sha256Hex } from "./modify_result.js";

const WINDOW_MS = 30 * 60 * 1000; // same as the life of an approval request
const DECLINE_MS = 10 * 60 * 1000;
const MAX_TRACKED = 200;
const DEFAULT_MAX_IDENTICAL = 3;

/** How many times one identical request may be made inside the window before it is stopped. PURIX_MCP_MAX_IDENTICAL_CALLS overrides. */
export function maxIdenticalCalls(): number {
  const raw = process.env.PURIX_MCP_MAX_IDENTICAL_CALLS;
  if (!raw) return DEFAULT_MAX_IDENTICAL;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MAX_IDENTICAL;
}

/** Hash of file contents as they are now, order-independent. A different file set or any changed byte gives a different hash. */
export function hashFiles(files: readonly { path: string; content: string }[]): string {
  const parts = [...files]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f) => `${f.path}\0${sha256Hex(f.content)}`);
  return sha256Hex(parts.join("\n"));
}

/** The key for one request: what is asked (preview or real), of which component, in which words, on which files. */
export function repeatKey(mode: "preview" | "apply", componentId: string, instruction: string, filesHash: string): string {
  return `${mode}|${computeRequestKey(componentId, instruction, filesHash)}`;
}

export type RepeatVerdict =
  | { kind: "run" }
  /** Answer with this text; nothing is run. */
  | { kind: "answer"; text: string; status: "dry_run" | "refused" };

interface Counter { count: number; since: number }
interface Preview { text: string; at: number; served: number }

export function createRepeatGuard(now: () => number = Date.now) {
  const attempts = new Map<string, Counter>();
  const previews = new Map<string, Preview>();
  const declines = new Map<string, number>();

  function prune(): void {
    const t = now();
    for (const [k, v] of attempts) if (t - v.since > WINDOW_MS) attempts.delete(k);
    for (const [k, v] of previews) if (t - v.at > WINDOW_MS) previews.delete(k);
    for (const [k, at] of declines) if (t - at > DECLINE_MS) declines.delete(k);
    // A bound, so a long session cannot grow these without limit. The oldest go first (Map keeps insertion order).
    for (const m of [attempts, previews, declines] as Map<string, unknown>[]) {
      while (m.size > MAX_TRACKED) m.delete(m.keys().next().value as string);
    }
  }

  return {
    /**
     * Called once per request, before any model work. Counts the request, then says whether to run it or answer from memory.
     * `tool` is only used to name the next step in the text the agent reads.
     */
    check(key: string, mode: "preview" | "apply", tool: string): RepeatVerdict {
      prune();
      const t = now();
      const prior = attempts.get(key);
      const counter = prior ?? { count: 0, since: t };
      counter.count++;
      attempts.set(key, counter);

      if (mode === "apply") {
        const declinedAt = declines.get(key);
        if (declinedAt !== undefined) {
          const mins = Math.max(1, Math.round((t - declinedAt) / 60000));
          return {
            kind: "answer",
            status: "refused",
            text:
              `Not asked again: the person declined this exact request ${mins} minute${mins === 1 ? "" : "s"} ago. Nothing was changed and nothing was re-run. ` +
              `Do not call ${tool} with the same request. Tell the person it was declined and ask what they want instead. ` +
              `If they now want it, change the request (different words or a different change); the same request is not put to them again for ${Math.round(DECLINE_MS / 60000)} minutes.`,
          };
        }
      }

      if (counter.count > maxIdenticalCalls()) {
        return { kind: "answer", status: "refused", text: stopText(tool, mode, counter.count - 1) };
      }

      if (mode === "preview") {
        const stored = previews.get(key);
        if (stored) {
          stored.served++;
          if (stored.served === 1) {
            return {
              kind: "answer",
              status: "dry_run",
              text:
                `Same preview as your earlier call (same request, files unchanged). Nothing was re-run: no model call, no tests, nothing written. Do not call it again.\n` +
                `Show this diff to the person, then call ${tool} WITHOUT dryRun to ask for their approval, or ask them what to change.\n\n${stored.text}`,
            };
          }
          return { kind: "answer", status: "refused", text: stopText(tool, mode, counter.count - 1) };
        }
      }
      return { kind: "run" };
    },

    /** A dry run that finished: keep its text so the same request is answered from memory. */
    rememberPreview(key: string, text: string): void {
      previews.set(key, { text, at: now(), served: 0 });
    },

    /** The person said no in their agent's window: do not put the same request to them again soon. */
    rememberDecline(key: string): void {
      declines.set(key, now());
    },
  };
}

export type RepeatGuard = ReturnType<typeof createRepeatGuard>;

function stopText(tool: string, mode: "preview" | "apply", priorCalls: number): string {
  const what = mode === "preview" ? "previewed" : "tried";
  return (
    `Stopped: this exact request has already been ${what} ${priorCalls} time${priorCalls === 1 ? "" : "s"} in the last ${Math.round(WINDOW_MS / 60000)} minutes and nothing has changed since. ` +
    `Nothing was re-run and nothing was written. Do not call ${tool} with it again. ` +
    (mode === "preview"
      ? `Use the diff from your earlier result: show it to the person, then call ${tool} without dryRun to ask for their approval, or ask them what to change. `
      : `Tell the person what the earlier result said, and ask them what to change. `) +
    `(An operator can raise this limit with PURIX_MCP_MAX_IDENTICAL_CALLS.)`
  );
}
