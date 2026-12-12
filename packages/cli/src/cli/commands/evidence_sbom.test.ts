import { describe, it } from "node:test";
import { expect } from "expect";
import { mkdtempSync, readFileSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { registerEvidenceSbom } from "./evidence_sbom.js";

describe("purix evidence sbom", () => {
  it("writes a CycloneDX file from the lock files and says what it read; an empty folder is a non-zero exit", async () => {
    const cwd = process.cwd();
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "sbom-cli-")));
    process.chdir(dir);
    const err: string[] = [];
    const saved = console.error;
    console.error = (...a: unknown[]) => void err.push(a.join(" "));
    const savedExit = process.exitCode;
    try {
      const run = async (...args: string[]) => {
        const program = new Command().exitOverride();
        registerEvidenceSbom(program.command("evidence"));
        await program.parseAsync(["node", "purix", "evidence", "sbom", ...args]);
      };
      process.exitCode = undefined;
      await run("--out", "bom.json");
      expect(process.exitCode).toBe(1);
      expect(err.join("\n")).toContain("no lock file");
      writeFileSync(join(dir, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/a": { version: "1.0.0" } } }));
      process.exitCode = undefined;
      err.length = 0;
      await run("--out", "bom.json");
      expect(process.exitCode).toBeUndefined();
      const bom = JSON.parse(readFileSync(join(dir, "bom.json"), "utf8"));
      expect(bom.bomFormat).toBe("CycloneDX");
      expect(bom.components[0].purl).toBe("pkg:npm/a@1.0.0");
      expect(err.join("\n")).toContain("1 component from package-lock.json");
    } finally {
      console.error = saved;
      process.exitCode = savedExit;
      process.chdir(cwd);
    }
  });
});
