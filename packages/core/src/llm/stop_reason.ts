// src/llm/stop_reason.ts
//
// WP-0.2. One word for "why did the model stop", the same for every provider, so callers do not read three vendors' codes.
//
//   complete   the model finished on its own (or hit a stop sequence)
//   truncated  the reply was cut off by the output limit; its text is incomplete and must not be parsed as if it were whole
//   refused    the vendor declined or blocked the reply
//   other      anything else, and anything not recognised below
//
// Only codes a vendor's current response documentation lists are mapped (read 2026-12-05):
//   Anthropic  platform.claude.com/docs/en/build-with-claude/handling-stop-reasons
//              end_turn "Claude completed its response naturally." | stop_sequence "Claude emitted one of your `stop_sequences`."
//              max_tokens "The response reached your `max_tokens` limit." | refusal "Claude declined to respond."
//              tool_use, pause_turn and model_context_window_exceeded are listed too; Purix sends no tools, and a filled context
//              window is not cured by a larger output limit, so all three are `other`.
//   OpenAI     developers.openai.com/api/reference/resources/chat/subresources/completions (`choices[].finish_reason`)
//              stop "the model hit a natural stop point or a provided stop sequence" | length "the maximum number of tokens
//              specified in the request was reached" | content_filter "content was omitted due to a flag from our content filters"
//              tool_calls and function_call are listed too and are `other`.
//   Gemini     ai.google.dev/api/generate-content (`Candidate.finishReason`)
//              STOP | MAX_TOKENS "The maximum number of tokens as specified in the request was reached." | SAFETY, BLOCKLIST,
//              PROHIBITED_CONTENT, SPII (generation stopped because of a block). RECITATION, LANGUAGE, OTHER,
//              MALFORMED_FUNCTION_CALL and FINISH_REASON_UNSPECIFIED are `other`.
//
// The 12 other registry entries speak the OpenAI shape and are read with the OpenAI table. A server that sends a code outside it
// gets `other`, which behaves like `complete`: nothing is retried on a code Purix does not understand.
//
// The vendor's own code is kept too (`stopCode`), but only when it looks like an enum word. It is never free text.

export type StopReason = "complete" | "truncated" | "refused" | "other";

export interface StopInfo {
  stopReason: StopReason;
  /** The provider's own short code, for the log. Absent when the provider sent none or sent something that is not an enum word. */
  stopCode?: string;
}

const ENUM_WORD = /^[A-Za-z0-9_.-]{1,40}$/;

function build(reason: StopReason, code: unknown): StopInfo {
  return typeof code === "string" && ENUM_WORD.test(code) ? { stopReason: reason, stopCode: code } : { stopReason: reason };
}

/** `undefined` when the provider sent no code at all (a bare reply), so absent stays distinct from "other". */
function hasCode(code: unknown): boolean {
  return code !== undefined && code !== null;
}

export function anthropicStop(code: unknown): StopInfo | undefined {
  if (!hasCode(code)) return undefined;
  switch (code) {
    case "end_turn":
    case "stop_sequence":
      return build("complete", code);
    case "max_tokens":
      return build("truncated", code);
    case "refusal":
      return build("refused", code);
    default:
      return build("other", code);
  }
}

export function openAiStop(code: unknown): StopInfo | undefined {
  if (!hasCode(code)) return undefined;
  switch (code) {
    case "stop":
      return build("complete", code);
    case "length":
      return build("truncated", code);
    case "content_filter":
      return build("refused", code);
    default:
      return build("other", code);
  }
}

export function geminiStop(code: unknown): StopInfo | undefined {
  if (!hasCode(code)) return undefined;
  switch (code) {
    case "STOP":
      return build("complete", code);
    case "MAX_TOKENS":
      return build("truncated", code);
    case "SAFETY":
    case "BLOCKLIST":
    case "PROHIBITED_CONTENT":
    case "SPII":
      return build("refused", code);
    default:
      return build("other", code);
  }
}

/**
 * Thrown by callLlm when a reply ended because of the output limit. The call has already been counted (budget and call log), so
 * the cost of the cut-off reply is not lost. `limit` is the output limit the call used, when Purix knows it.
 */
export class OutputTruncatedError extends Error {
  readonly limit: number | undefined;
  constructor(limit: number | undefined) {
    super(
      limit === undefined
        ? "The model's reply was cut off by the provider's output limit."
        : `The model's reply was cut off at the output limit of ${limit} tokens.`,
    );
    this.name = "OutputTruncatedError";
    this.limit = limit;
  }
}
