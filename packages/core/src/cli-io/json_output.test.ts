// WP-3.1: the envelope helper.
import { describe, it } from "node:test";
import { expect } from "expect";
import { JsonEnvelopeSchema, envelope, withEnvelope } from "./json_output";
import { EXIT, EXIT_WORDS } from "./exit_codes";

describe("json_output envelope", () => {
  it("carries the exit code and its word for every code in the map", () => {
    for (const code of Object.values(EXIT)) {
      const e = envelope("purix.x", code);
      expect(e).toEqual({ schema: "purix.x", version: 1, exitCode: code, exitWord: EXIT_WORDS[code] });
      expect(() => JsonEnvelopeSchema.parse(e)).not.toThrow();
    }
  });
  it("a code outside the map gets the word 'other' instead of undefined", () => {
    expect(envelope("purix.x", 77).exitWord).toBe("other");
  });
  it("puts the envelope in front of the data and keeps the data", () => {
    expect(withEnvelope("purix.x", 0, { a: 1 })).toEqual({ schema: "purix.x", version: 1, exitCode: 0, exitWord: "ok", a: 1 });
  });
  it("refuses data that carries an envelope name, so a collision is a bug found here", () => {
    for (const k of ["schema", "version", "exitCode", "exitWord"]) expect(() => withEnvelope("purix.x", 0, { [k]: 1 })).toThrow(k);
  });
  it("rejects a schema name that is not purix.<command>", () => {
    expect(() => JsonEnvelopeSchema.parse({ schema: "check", version: 1, exitCode: 0, exitWord: "ok" })).toThrow();
  });
});
