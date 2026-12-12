// packages/cli/src/cli/commands/evidence_sbom.ts
//
// `purix evidence sbom` (master plan S6.6): a CycloneDX 1.6 bill of materials from the project's lock files, for the evidence export.
// Read-only: no model, no network, nothing appended to the audit chain, and it needs no Purix store (it only reads lock files).
// Attach it to the existing `evidence` command with registerEvidenceSbom(evidenceCommand); see the handoff for the one line in evidence.ts.
import type { Command } from "commander";

export function registerEvidenceSbom(evidence: Command): void {
  evidence
    .command("sbom")
    .description("Write a CycloneDX 1.6 bill of materials from the lock files in this folder (read-only, nothing is fetched)")
    .option("--out <file>", "write to a file instead of stdout")
    .action(async (opts: { out?: string }) => {
      try {
        const [{ buildSbom }, atomic] = await Promise.all([import("@purix/core/evidence/sbom"), import("@purix/core/platform/atomic_write")]);
        const r = buildSbom(process.cwd());
        const text = JSON.stringify(r.bom, null, 2) + "\n";
        if (opts.out) atomic.writeFileAtomic(opts.out, text);
        else process.stdout.write(text);
        // The summary goes to stderr so stdout stays a clean JSON document.
        console.error(`${opts.out ? `Bill of materials written to ${opts.out}: ` : "Bill of materials: "}${r.summary}.`);
        for (const p of r.problems) console.error(`  problem: ${p}`);
        if (r.sources.length === 0 || r.problems.length > 0) process.exitCode = 1;
      } catch (err) {
        console.error(`🛑 ${err instanceof Error ? err.message : String(err)}`);
        process.exitCode = 2;
      }
    });
}
