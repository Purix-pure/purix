import { describe, it } from "node:test";
import { expect } from "expect";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

describe("confirm() on an open pipe that sends nothing", () => {
  it("answers no by itself", async () => {
    const module = pathToFileURL(fileURLToPath(new URL("./confirm.ts", import.meta.url))).href;
    const script = `const c = await import(${JSON.stringify(module)}); c.setPipedAnswerWaitForTests(300); process.stdout.write(String(await c.confirm("Go?"))); process.exit(0);`;
    const env = { ...process.env, PURIX_AUTO_CONFIRM: "", PURIX_NO_INPUT: "" };
    const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { stdio: ["pipe", "pipe", "ignore"], env });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    const code = await new Promise((done) => child.on("exit", done));
    expect(code).toBe(0);
    expect(out.trim().endsWith("false")).toBe(true);
  });
});
