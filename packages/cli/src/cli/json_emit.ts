// packages/cli/src/cli/json_emit.ts
//
// WP-3.1: how a command writes its `--json` document. The command's Zod schema (cli/json_schemas.ts) checks the data BEFORE it is written, so
// the shape in docs/CLI_JSON.md and the shape on stdout cannot drift apart, and the same schema is what the process tests check the output against.
// The envelope (schema, version, exitCode, exitWord) is built by @purix/core/cli-io/json_output; the writer is json_out.ts (one document on stdout).
//
// Rules every `--json` command follows (docs/CLI_JSON.md):
//   - The exit code of a run is the same with and without --json. This helper sets `process.exitCode` from the document's own `exitCode`, so the two cannot differ.
//   - A RESULT that is also a failure (a chain that does not verify, a store that is absent) is a document with that exit code. The note a person reads still goes to stderr.
//   - A BAD CALL (an unknown --group, a flag combination that has no meaning) writes nothing to stdout, explains on stderr and uses the exit code the text form uses.
import type { z } from "zod";

/** The command's own fields: the document's fields without the four envelope fields, which emitJson adds. */
type OwnFields<S extends z.ZodType> = Omit<z.input<S>, "schema" | "version" | "exitCode" | "exitWord">;

export async function emitJson<S extends z.ZodType<Record<string, unknown>>>(schema: S, schemaName: string, exitCode: number, data: OwnFields<S>): Promise<void> {
  const { withEnvelope } = await import("@purix/core/cli-io/json_output");
  const { writeJsonDocument } = await import("./json_out.js");
  const doc = withEnvelope(schemaName, exitCode, data as Record<string, unknown>);
  // A document that does not match its own schema is a bug in the command, found here and not by a script reading the output.
  const checked = schema.safeParse(doc);
  if (!checked.success) throw new Error(`internal error: the ${schemaName} document does not match its schema: ${checked.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
  writeJsonDocument(doc);
  if (exitCode !== 0) process.exitCode = exitCode;
}

/** A bad call in `--json` mode: stdout stays empty, the explanation goes to stderr, the exit code is the text form's. */
export function jsonUsageError(message: string, exitCode: number): void {
  process.stderr.write(`${message}\n`);
  process.exitCode = exitCode;
}
