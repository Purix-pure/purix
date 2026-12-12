// packages/cli/src/cli/json_out.ts
//
// WP-3.1: the one place the CLI writes a `--json` document. One JSON document and a newline on stdout, nothing else. A note for the person in
// this mode goes to stderr so stdout stays one document. The envelope itself is built by @purix/core/cli-io/json_output.

/** Writes one JSON document and a newline to stdout, and nothing else. */
export function writeJsonDocument(doc: unknown): void {
  process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
}

/** A note for the person in `--json` mode. It goes to stderr. */
export function jsonNote(line: string): void {
  process.stderr.write(`${line}\n`);
}
