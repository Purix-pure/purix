// packages/cli/src/cli/commands/doctor.ts
//
// `purix doctor` (S2.1): one screen of what protects a change here, now. It formats what @purix/core/doctor/protection_facts returns and
// decides nothing. It reads settings and what is installed; it runs no change, calls no model and uses no network.
import type { Command } from "commander";

const GROUPS: { state: "on" | "off" | "not-checked" | "not-isolated"; title: string; mark: string }[] = [
  { state: "not-isolated", title: "Not isolated", mark: "!" },
  { state: "off", title: "Off", mark: "-" },
  { state: "not-checked", title: "Not checked", mark: "?" },
  { state: "on", title: "On", mark: "+" },
];

export function registerDoctorCommands(program: Command) {
  program
    .command("doctor")
    .description("Show what protects a change here: what is on, off, not checked, and not isolated (reads settings; runs nothing)")
    .option("--json", "Print the facts as JSON")
    .action(async (opts: { json?: boolean }) => {
      const { describeProtection, gatherProtectionInputs } = await import("@purix/core/doctor/protection_facts");
      const { findProjectRoot } = await import("@purix/core/platform/project_root");
      const cwd = process.cwd();
      const found = findProjectRoot(cwd);
      const root = found !== null ? found.root : null;
      const report = describeProtection(gatherProtectionInputs({ root: root !== null ? root : null }));
      // WP-1.2: reads the configured provider's model ids and says so when one has no capability record. Reads settings only; no call, no key needed.
      const modelWarnings: string[] = [];
      try {
        const { activeProviderId, getProvider } = await import("@purix/core/llm/providers");
        const { capabilityWarning } = await import("@purix/core/llm/capabilities");
        const id = activeProviderId();
        const p = getProvider(id);
        for (const m of new Set([p.modelFor("low"), p.modelFor("high")])) { const w = capabilityWarning(id, m); if (w !== undefined) modelWarnings.push(w); }
      } catch { /* no provider configured, or no key yet: nothing to warn about here; "purix provider status" reports that */ }
      if (opts.json === true) {
        // WP-3.1: the fields it always had, plus the common envelope (schema, version, exitCode, exitWord). Nothing else on stdout.
        const { withEnvelope } = await import("@purix/core/cli-io/json_output"); const { writeJsonDocument } = await import("../json_out.js");
        writeJsonDocument(withEnvelope("purix.doctor", 0, { folder: cwd, project: root, ...report, modelWarnings }));
        return;
      }
      console.log(`Protection in ${cwd}\n`);
      for (const g of GROUPS) {
        const facts = report.facts.filter((f) => f.state === g.state);
        if (facts.length === 0) continue;
        console.log(`${g.title}`);
        for (const f of facts) {
          console.log(`  ${g.mark} ${f.label}: ${f.detail}`);
          if (f.change !== undefined) console.log(`      to change: ${f.change}`);
        }
        console.log("");
      }
      console.log(report.summary);
      for (const w of modelWarnings) console.log(`\nNote: ${w}`);
    });
}
