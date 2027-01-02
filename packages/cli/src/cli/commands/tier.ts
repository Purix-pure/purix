// packages/cli/src/cli/commands/tier.ts
//
// CLI surface for tier/entitlements. `tier-set` (a locally-editable
// offline license key) is retired as of Part 3/4 — the whole point of
// the new backend is replacing that spoofable local flag with a
// server-verified one. Becoming Pro now happens via `purix login`
// (cli/commands/auth.ts) against whatever the billing/licenses system
// says server-side, not by handing this CLI a key it can only check the
// *format* of. `tier-status` stays, and now does a live refresh rather
// than only reading whatever's cached.
import type { Command } from "commander";

export function registerTierCommands(program: Command) {
  program
    .command("tier-status")
    .description("Show current tier and what it unlocks (refreshes from the server if logged in)")
    .option("--json", "print the tier and its limits as one JSON document (schema purix.tier-status); a refresh problem is a note on stderr and in refreshNote")
    .action(async (opts: { json?: boolean }) => {
      const { getEntitlements, refreshEntitlements } = await import("@purix/core/licensing/tier");
      let refreshNote: string | null = null;
      try {
        const refreshed = await refreshEntitlements();
        if (refreshed.reason) { console.warn(`  (${refreshed.reason})`); refreshNote = refreshed.reason; }
      } catch (err) {
        // A real rejection (e.g. an expired/invalid session) still falls
        // through to printing whatever's cached below, rather than
        // aborting the whole command — tier-status should always show
        // *something*, even a stale answer with a warning.
        console.warn(`  (couldn't refresh from the server: ${err instanceof Error ? err.message : String(err)})`);
        refreshNote = `couldn't refresh from the server: ${err instanceof Error ? err.message : String(err)}`;
      }
      const ent = getEntitlements();
      if (opts.json) { await (await import("./data_commands_json.js")).tierStatusJson(ent, refreshNote); return; }
      console.log(`Tier: ${ent.tier}`);
      console.log(`  Component limit:        ${ent.componentLimit === null ? "unlimited" : `${ent.componentLimit} tracked components`}`);
      console.log(`  Audit export:           ${ent.auditExport ? "✅" : "❌"}`);
      console.log(`  Webhooks:               ${ent.webhooks ? "✅" : "❌"}`);
      if (ent.tier === "free") {
        console.log(`\nPro cannot be bought during this beta. If you already have it, run "purix login".`);
      }
    });
}
