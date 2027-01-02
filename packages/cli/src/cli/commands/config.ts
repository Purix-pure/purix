// packages/cli/src/cli/commands/config.ts
//
// Part 2: `purix config set/get/delete`, backed by the new generic
// project-local key-value store in packages/core/src/state/config.ts.
import type { Command } from "commander";

async function loadConfigRuntime() {
  const configModule = await import("@purix/core/state/config");
  return { config: configModule.config };
}

/** The settings something in Purix reads. A new one is added here, or `config set` refuses it. */
export const KNOWN_KEYS = ["auto-commit", "language", "show-savings", "milestone-threshold", "scope_stop_on_surprise", "scheduler.enabled", "scheduler.verifyAtStart", "scheduler.compactionIntervalMs", "scheduler.auditVerifyIntervalMs", "scheduler.auditPruneIntervalMs", "scheduler.auditRetentionDays", "scheduler.auditExportIntervalMs", "scheduler.logPruneIntervalMs", "scheduler.logRetentionDays", "operationLibrary.maxEntries", "purix.shareProjectId"];

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

export function registerConfigCommands(program: Command) {
  const configCmd = program.command("config").description("List optional data flows, or read or change local Purix configuration for this project")
    .option("--json", "with no subcommand (or with list): print the optional data flows as one JSON document (schema purix.config.list)");

  // TR-C07: `purix config` (and `purix config list`) show every optional flow, its state and last upload.
  // Read-only; see config_flows.ts.
  // `--json` is declared on `config` and on `config list`; optsWithGlobals() reads it whichever of the two the command line put it on.
  const showFlows = async (_opts: unknown, command: Command) => {
    const asJson = Boolean(command.optsWithGlobals<{ json?: boolean }>().json);
    const { describeOptionalFlows, formatFlows } = await import("./config_flows.js");
    const { readTelemetry, effectiveConsent, hasStoredChoice } = await import("@purix/core/usage/consent");
    const { loadSession } = await import("@purix/core/security/session");
    const { purixEnv } = await import("@purix/core/platform/env");
    const { statSync } = await import("node:fs");
    const path = await import("node:path");
    const { purixDir } = await import("@purix/core/platform/layout");
    const providers = await import("@purix/core/llm/providers");
    const { DEFAULT_API_BASE_URL } = await import("@purix/core/security/api_contract");

    const t = readTelemetry();
    const eff = effectiveConsent(t.state);
    let login: { email: string } | null = null;
    try { const s = loadSession(); if (s) login = { email: s.email }; } catch { /* unreadable store: show as not signed in */ }
    let syncTime: string | null = null;
    try { syncTime = statSync(path.join(purixDir(process.cwd()), "savings-sync.json")).mtime.toISOString(); } catch { /* none yet */ }
    let providerId: string | null = null;
    let keySource: "stored" | "stored_folder" | "environment" | "missing" | null = null;
    try {
      providerId = providers.activeProviderId();
      keySource = providers.providerKeyStatus(providerId)?.source ?? null;
    } catch { /* no provider configured */ }

    const flows = describeOptionalFlows({
      telemetry: { stored: hasStoredChoice(), state: t.state, crashDiagnostics: t.crashDiagnostics, effective: { sharing: eff.reason === "enabled", reason: eff.reason } },
      login,
      savingsSyncFileTime: syncTime,
      apiUrl: purixEnv("PURIX_API_URL") ?? DEFAULT_API_BASE_URL,
      provider: { id: providerId, keySource },
      webhookUrlSet: Boolean(purixEnv("PURIX_WEBHOOK_URL")),
    });
    if (asJson) { await (await import("./data_commands_json.js")).configListJson(flows); return; }
    console.log(formatFlows(flows));
  };
  configCmd.action(showFlows);
  configCmd.command("list").description("List every optional data flow, its state and when it last sent anything")
    .option("--json", "print the optional data flows as one JSON document (schema purix.config.list)")
    .action(showFlows);

  configCmd
    .command("set <key> <value>")
    .description("Set a config value (e.g. `purix config set show-savings off`)")
    .action(async (key: string, value: string) => {
      const runtime = await loadConfigRuntime();
      // Coerce obviously-numeric/boolean-looking values so, e.g.,
      // `purix config set milestone-threshold 100` is stored as a number,
      // not the literal string "100" — matters for the milestone-upsell
      // comparison in lifecycle.ts.
      let coerced: string | number | boolean = value;
      if (value === "true" || value === "false") coerced = value === "true";
      else if (value !== "" && !Number.isNaN(Number(value))) coerced = Number(value);

      if (!KNOWN_KEYS.includes(key)) {
        const near = KNOWN_KEYS.find((k) => k.toLowerCase().includes(key.toLowerCase()) || distance(k, key) <= 3);
        console.error(`Unknown setting "${key}".${near ? ` Did you mean "${near}"?` : ""} Known settings: ${KNOWN_KEYS.join(", ")}. Nothing was changed.`);
        process.exitCode = 1;
        return;
      }
      // Turning approval off is a person's decision: an agent's pipe has no terminal.
      if (key === "auto-commit" && coerced === true && !process.stdin.isTTY) {
        console.error("auto-commit can only be turned on from a terminal, by a person. Nothing was changed.");
        process.exitCode = 1;
        return;
      }
      runtime.config.set(key, coerced);
      console.log(`✅ ${key} = ${coerced}`);
    });

  configCmd
    .command("get <key>")
    .description("Show a config value")
    .option("--json", "print the key and its value as one JSON document (schema purix.config.get; a key that is not set has set: false and value: null)")
    .action(async (key: string, _opts: unknown, command: Command) => {
      const runtime = await loadConfigRuntime();
      const value = runtime.config.get(key);
      if (command.optsWithGlobals<{ json?: boolean }>().json) { await (await import("./data_commands_json.js")).configGetJson(key, value); return; }
      console.log(value === undefined ? `(not set)` : String(value));
    });

  configCmd
    .command("delete <key>")
    .description("Remove a config override, reverting to the default")
    .action(async (key: string) => {
      const runtime = await loadConfigRuntime();
      runtime.config.delete(key);
      console.log(`✅ ${key} reset to default.`);
    });
}
