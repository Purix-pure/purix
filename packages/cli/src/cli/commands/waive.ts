// packages/cli/src/cli/commands/waive.ts
//
// `purix waive add|list|remove` (master plan S6.4). A finding accepted for a named reason, owner and expiry date, stored in
// purix.waivers.json and written to the audit chain. The rules are in @purix/core/gates/waivers; this file only reads arguments
// and prints. A waived finding is reported as waived, never as a pass.
import type { Command } from "commander";
import { isRuleRead } from "@purix/core/gates/waivers";

/**
 * S6.15: the rules a waiver is read for today. `security:` and `trust:` findings are read at the change doors (gates/waiver_wiring.ts, R8-X);
 * `licence` is read by the licence check and `coverage` by the coverage policy (the list is `isRuleRead` in gates/waivers.ts). Any other rule is stored and listed but nothing reads it, so it changes no outcome.
 */
export function unreadRuleWarning(rule: string): string | undefined {
  if (isRuleRead(rule)) return undefined;
  return `Nothing reads the rule "${rule.trim()}" yet, so this waiver is recorded but changes no result. Only security:, trust:, licence and coverage waivers are used today.`;
}

export function registerWaiveCommand(program: Command): void {
  const waive = program.command("waive").description("Accept a finding for a named reason, owner and expiry date (recorded; never a pass)");

  waive
    .command("add")
    .description("Add a waiver")
    .requiredOption("--rule <rule>", "the rule of the finding, e.g. licence or diff_budget")
    .requiredOption("--reason <text>", "why it is accepted")
    .requiredOption("--owner <name>", "who answers for it")
    .requiredOption("--expires <date>", "last day it is honoured, YYYY-MM-DD")
    .option("--path <glob>", "limit it to matching files (default: the rule everywhere)")
    .action(async (opts: { rule: string; reason: string; owner: string; expires: string; path?: string }) => {
      const [{ addWaiver }, { loadProjectPolicy }] = await Promise.all([import("@purix/core/gates/waivers"), import("@purix/core/config/project_policy")]);
      const policy = loadProjectPolicy(process.cwd());
      const r = addWaiver(process.cwd(), { rule: opts.rule, reason: opts.reason, owner: opts.owner, expires: opts.expires, ...(opts.path ? { path: opts.path } : {}) }, { maxDays: policy.settings.waiverMaxDays });
      if (!r.ok) {
        console.error(`\n🛑 ${r.reason}`);
        process.exitCode = 1;
        return;
      }
      console.log(`\n✅ Waiver ${r.waiver.id} added: "${r.waiver.rule}"${r.waiver.path ? ` on ${r.waiver.path}` : ""}, owner ${r.waiver.owner}, until ${r.waiver.expires}. Recorded in the audit chain. Commit purix.waivers.json so the team sees it.`);
      const unread = unreadRuleWarning(r.waiver.rule);
      if (unread) console.log(`  ⚠ ${unread}`);
    });

  waive
    .command("list")
    .description("Show every waiver and whether it is still honoured")
    .action(async () => {
      const [{ loadWaivers }, { loadProjectPolicy }] = await Promise.all([import("@purix/core/gates/waivers"), import("@purix/core/config/project_policy")]);
      const loaded = loadWaivers(process.cwd(), new Date(), loadProjectPolicy(process.cwd()).settings.waiverMaxDays);
      if (loaded.state === "absent") return void console.log("No waivers: every finding counts.");
      for (const w of loaded.active) console.log(`  active   ${w.id}  ${w.rule}${w.path ? ` ${w.path}` : ""}  owner ${w.owner}  until ${w.expires}  (${w.reason})`);
      for (const w of loaded.expired) console.log(`  expired  ${w.id}  ${w.rule}${w.path ? ` ${w.path}` : ""}  owner ${w.owner}  ended ${w.expires}  (no longer honoured)`);
      for (const p of loaded.problems) console.log(`  problem  ${p}`);
      if (loaded.active.length + loaded.expired.length === 0 && loaded.problems.length === 0) console.log("No waivers: every finding counts.");
    });

  waive
    .command("remove <id>")
    .description("Remove a waiver")
    .action(async (id: string) => {
      const { removeWaiver } = await import("@purix/core/gates/waivers");
      const r = removeWaiver(process.cwd(), id);
      if (!r.ok) {
        console.error(`\n🛑 ${r.reason}`);
        process.exitCode = 1;
        return;
      }
      console.log(`\n✅ Waiver ${id} removed. Recorded in the audit chain.`);
    });
}
