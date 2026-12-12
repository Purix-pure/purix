// packages/core/src/cli-io/json_output.ts
//
// WP-3.1: the envelope of a `--json` document, built here and written by the CLI (packages/cli/src/cli/json_out.ts). Core does not write to
// stdout itself: the single-point ratchet (R1) forbids a new file doing it. The document is the ONLY thing on stdout; a command in this mode
// sends every note, progress line and warning to stderr. The common envelope, written in docs/CLI_JSON.md:
//   schema    a name, "purix.<command>"          (the legacy `check` report keeps its number 1; see docs/CLI_JSON.md)
//   version   1, a whole number, raised only when an existing field changes meaning
//   exitCode  the process exit code, from cli-io/exit_codes
//   exitWord  its word from EXIT_WORDS
// Everything else is the command's own data. Fields are only ever added.
import { z } from "zod";
import { EXIT_WORDS, type ExitCode } from "./exit_codes.js";

export const JsonEnvelopeSchema = z.object({
  schema: z.string().regex(/^purix\.[a-z0-9-]+(\.[a-z0-9-]+)*$/),
  version: z.number().int().positive(),
  exitCode: z.number().int().min(0).max(255),
  exitWord: z.string(),
});
export type JsonEnvelope = z.infer<typeof JsonEnvelopeSchema>;

/** The envelope fields for a command's result. `exitWord` is "other" for a code that is not in the exit-code map. */
export function envelope(schema: string, exitCode: number, version = 1): JsonEnvelope {
  return { schema, version, exitCode, exitWord: EXIT_WORDS[exitCode as ExitCode] ?? "other" };
}

/** `data` with the envelope in front. The envelope's names win: a data field called `schema` is a bug caught here, not shipped. */
export function withEnvelope<T extends Record<string, unknown>>(schema: string, exitCode: number, data: T, version = 1): JsonEnvelope & T {
  for (const k of ["schema", "version", "exitCode", "exitWord"]) {
    if (k in data) throw new Error(`json_output: the data of ${schema} must not carry its own "${k}"`);
  }
  return { ...envelope(schema, exitCode, version), ...data };
}
