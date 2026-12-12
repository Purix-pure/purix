// Preloaded by `pnpm test` after test_user_dir.mjs (WP-4.1). Every tool result any test in this package produces is checked
// against the outputSchema its tool declares, with the validator the MCP SDK client uses, and against the rule that a tool
// without an output schema declares none. A result that does not match throws inside the tool call, so the test that made it fails.
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { listPurixTools, setResultObserverForTests } from "../src/server.ts";

const validator = new AjvJsonSchemaValidator();
const compiled = new Map();
for (const t of listPurixTools()) if (t.outputSchema) compiled.set(t.name, validator.getValidator(t.outputSchema));

setResultObserverForTests((tool, result) => {
  const check = compiled.get(tool);
  if (!check) return;
  const sc = result.structuredContent;
  if (sc === undefined) throw new Error(`output contract: ${tool} returned no structuredContent but declares an outputSchema`);
  const v = check(sc);
  if (!v.valid) throw new Error(`output contract: ${tool} result does not match its outputSchema: ${v.errorMessage} (structuredContent: ${JSON.stringify(sc).slice(0, 400)})`);
});

// Consistency of the text and the verdict: wording that says a change landed must come with status "applied", and "applied"
// must only come with such wording. Catches a handler whose text and recorded outcome drift apart.
const LANDED = /verified and committed for|Successfully ingested and committed|" created \(v\d+\)/;
const previous = setResultObserverForTests;
const base = (tool, result) => {
  const check = compiled.get(tool);
  if (!check || tool === "purix_approval_status") return;
  const text = (result.content ?? []).map((p) => p.text ?? "").join("\n");
  const status = result.structuredContent?.status;
  const says = LANDED.test(text);
  if (says && status !== "applied") throw new Error(`output contract: ${tool} text says the change landed but status is ${status}`);
  if (!says && status === "applied") throw new Error(`output contract: ${tool} status is applied but the text does not say a change landed`);
};
previous((tool, result) => {
  const check = compiled.get(tool);
  if (check) {
    const sc = result.structuredContent;
    if (sc === undefined) throw new Error(`output contract: ${tool} returned no structuredContent but declares an outputSchema`);
    const v = check(sc);
    if (!v.valid) throw new Error(`output contract: ${tool} result does not match its outputSchema: ${v.errorMessage} (structuredContent: ${JSON.stringify(sc).slice(0, 400)})`);
  }
  base(tool, result);
});
