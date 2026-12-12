// WP-0.2: the stop-reason tables, one test per vendor, including codes the table does not know and values that are not codes.
import { describe, it } from "node:test";
import { expect } from "expect";
import { anthropicStop, geminiStop, openAiStop, OutputTruncatedError } from "./stop_reason";

describe("stop reason tables", () => {
  it("Anthropic", () => {
    expect(anthropicStop("end_turn")).toEqual({ stopReason: "complete", stopCode: "end_turn" });
    expect(anthropicStop("stop_sequence")).toEqual({ stopReason: "complete", stopCode: "stop_sequence" });
    expect(anthropicStop("max_tokens")).toEqual({ stopReason: "truncated", stopCode: "max_tokens" });
    expect(anthropicStop("refusal")).toEqual({ stopReason: "refused", stopCode: "refusal" });
    for (const code of ["tool_use", "pause_turn", "model_context_window_exceeded", "something_new"]) {
      expect(anthropicStop(code)).toEqual({ stopReason: "other", stopCode: code });
    }
  });
  it("OpenAI-compatible", () => {
    expect(openAiStop("stop")).toEqual({ stopReason: "complete", stopCode: "stop" });
    expect(openAiStop("length")).toEqual({ stopReason: "truncated", stopCode: "length" });
    expect(openAiStop("content_filter")).toEqual({ stopReason: "refused", stopCode: "content_filter" });
    for (const code of ["tool_calls", "function_call", "eos"]) expect(openAiStop(code)).toEqual({ stopReason: "other", stopCode: code });
  });
  it("Gemini", () => {
    expect(geminiStop("STOP")).toEqual({ stopReason: "complete", stopCode: "STOP" });
    expect(geminiStop("MAX_TOKENS")).toEqual({ stopReason: "truncated", stopCode: "MAX_TOKENS" });
    for (const code of ["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"]) expect(geminiStop(code)).toEqual({ stopReason: "refused", stopCode: code });
    for (const code of ["RECITATION", "LANGUAGE", "OTHER", "MALFORMED_FUNCTION_CALL", "FINISH_REASON_UNSPECIFIED"]) {
      expect(geminiStop(code)).toEqual({ stopReason: "other", stopCode: code });
    }
  });
  it("a missing code gives no answer at all, so absent stays distinct from 'other'", () => {
    for (const f of [anthropicStop, openAiStop, geminiStop]) {
      expect(f(undefined)).toBeUndefined();
      expect(f(null)).toBeUndefined();
    }
  });
  it("a value that is not an enum word is 'other' and its text is dropped; a non-string is 'other' too", () => {
    for (const f of [anthropicStop, openAiStop, geminiStop]) {
      expect(f("this has spaces and is far too long to be a code, so it is text")).toEqual({ stopReason: "other" });
      expect(f(42)).toEqual({ stopReason: "other" });
      expect(f({ reason: "length" })).toEqual({ stopReason: "other" });
    }
  });
  it("OutputTruncatedError says the limit when it is known and does not invent one when it is not", () => {
    expect(new OutputTruncatedError(4096).message).toContain("4096");
    expect(new OutputTruncatedError(undefined).message).not.toMatch(/\d/);
    expect(new OutputTruncatedError(4096).limit).toBe(4096);
  });
});
