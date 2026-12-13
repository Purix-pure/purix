// src/llm/budget.ts
import { purixEnv } from "../platform/env.js";
import { getDbCompat as getDb } from "../manifest/store.js";
import { withSqliteRetry, SqliteRetryExhaustedError } from "./sqlite_retry.js";
import { recordOverrideAudit } from "../security/override_audit.js";
import { getProjectId } from "../state/project_id.js";
import { createRequire } from "node:module";

/** The one place this file talks to the person (single-point rule R1). Same stream as before: stdout. */
const say = (line: string): void => console.log(line);
const require = createRequire(import.meta.url);

const PRICE_PER_1M_INPUT_USD = 0.10;
const PRICE_PER_1M_OUTPUT_USD = 0.40;

function ensureBudgetTable(): void {
  // ADR-042 note: under real multi-process contention (two worktrees'
  // processes initializing this table for the first time at once), every
  // one of these statements can hit SQLITE_BUSY/"database is locked" —
  // confirmed via budget_worktree.test.ts. Previously unwrapped, so that
  // error escaped raw past assertBudgetAvailable's own retry/catch logic
  // entirely, since this function runs before that logic does. Wrapping
  // each statement in withSqliteRetry is safe to let throw upward on
  // exhaustion (as SqliteRetryExhaustedError, or a non-busy error
  // unchanged) — assertBudgetAvailable's caller-facing catch already
  // knows how to turn that into an honest "refusing this call" result
  // rather than a raw crash.
  withSqliteRetry(() => {
    const db = getDb();
    db.run(`
      CREATE TABLE IF NOT EXISTS budget_state (
        repo_id TEXT PRIMARY KEY,
        total_spent_usd REAL NOT NULL DEFAULT 0,
        calls INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      )
    `);
  }, "budget_ensure_table");

  const repoId = getProjectId();
  const existing = withSqliteRetry(() => {
    const db = getDb();
    return db.query(`SELECT 1 FROM budget_state WHERE repo_id = ?`).get(repoId);
  }, "budget_ensure_lookup");

  if (!existing) {
    withSqliteRetry(() => {
      const db = getDb();
      // CREATE TABLE + the INSERT below (also OR IGNORE, also inside its
      // own retry) together mean: even if two processes both reach this
      // branch for the same never-before-seen repoId at once, each
      // individual statement is retried past transient busy errors and
      // the row ends up inserted exactly once either way.
      try {
        const legacy = db.query(`SELECT total_spent_usd, calls, updated_at FROM budget_state WHERE id = 1`).get() as { total_spent_usd: number; calls: number; updated_at: string } | null;
        if (legacy) {
          db.run(
            `INSERT INTO budget_state (repo_id, total_spent_usd, calls, updated_at) VALUES (?, ?, ?, ?)`,
            [repoId, legacy.total_spent_usd, legacy.calls, legacy.updated_at]
          );
          say(`  [budget] Migrated legacy global budget state into repository ID ${repoId}`);
        }
      } catch { /* one-time best-effort migration — safe to skip if it fails */ }
    }, "budget_ensure_migrate");

    withSqliteRetry(() => {
      const db = getDb();
      db.run(
        `INSERT OR IGNORE INTO budget_state (repo_id, total_spent_usd, calls, updated_at) VALUES (?, 0, 0, ?)`,
        [repoId, new Date().toISOString()]
      );
    }, "budget_ensure_insert");
  }
}

interface BudgetSnapshotRow {
  total_spent_usd: number;
  calls: number;
  updated_at: string;
}

function readBudgetRow(): BudgetSnapshotRow {
  ensureBudgetTable();
  const db = getDb();
  const repoId = getProjectId();
  const row = db
    .query(`SELECT total_spent_usd, calls, updated_at FROM budget_state WHERE repo_id = ?`)
    .get(repoId) as BudgetSnapshotRow | null;
  return row ?? { total_spent_usd: 0, calls: 0, updated_at: new Date().toISOString() };
}

function getCeiling(): number {
  const raw = purixEnv("PURIX_COST_CEILING_USD");
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 5.0;
}

let invocationOverrideReason: string | undefined = undefined;

export function setBudgetOverride(reason?: string): void {
  invocationOverrideReason = reason;
}

export function assertBudgetAvailable(estimatedCost = 0.05): number {
  const ceiling = getCeiling();

  let success: boolean;
  try {
    // Inside the try on purpose: when two processes open a new ledger at once, it is the table set-up that can stay busy longest, and its
    // SqliteRetryExhaustedError must become the same honest "refusing this call" result as a busy reserve below, not a raw error.
    ensureBudgetTable();
    success = withSqliteRetry(() => {
      const db = getDb();
      const repoId = getProjectId();
      const res = db.run(
        `UPDATE budget_state
         SET total_spent_usd = total_spent_usd + ?, calls = calls + 1, updated_at = ?
         WHERE repo_id = ? AND total_spent_usd + ? <= ?`,
        [estimatedCost, new Date().toISOString(), repoId, estimatedCost, ceiling]
      );
      return res.changes > 0;
    }, "budget_reserve");
  } catch (err) {
    if (err instanceof SqliteRetryExhaustedError) {
      // Under heavy concurrent contention we couldn't even confirm
      // whether budget is available — the safe default is to refuse the
      // spend rather than let an ambiguous state through, and to surface
      // it as the same kind of "can't proceed right now" result callers
      // already handle, not a raw driver error.
      throw new Error(
        `Cost guardrail check is temporarily unavailable due to high concurrent load ` +
          `(${err.message}). Refusing this LLM call rather than risk an unchecked spend — retry shortly.`,
        { cause: err }
      );
    }
    throw err;
  }

  if (!success) {
    // F03-09 follow-up: an armed override is used only here, when the guard would really have refused this call. Before, it was
    // spent (and an audit row saying "Budget exceeded" written) on the first call of a run even when the ceiling was far away.
    if (invocationOverrideReason !== undefined) {
      const reason = invocationOverrideReason;
      invocationOverrideReason = undefined;
      const state = readBudgetRow();
      recordOverrideAudit("BudgetGate", reason, `Budget exceeded: $${state.total_spent_usd.toFixed(4)} / $${ceiling.toFixed(2)}`);
      say(`  [override] BudgetGate overridden: ${reason.trim()} (covers this one model call only; later calls are checked again)`);
      return 0;
    }
    const state = readBudgetRow();
    throw new Error(
      `Cost guardrail tripped: estimated spend $${state.total_spent_usd.toFixed(4)} has reached the ` +
        `hard ceiling of $${ceiling.toFixed(2)} for this repository. ` +
        `To start a new budget, run: purix budget reset --reason "<why>". ` +
        `To raise the ceiling instead, set PURIX_COST_CEILING_USD. ` +
        `Refusing further LLM calls until one of these is done.`
    );
  }

  return estimatedCost;
}

/**
 * Start this repository's budget again from zero (A10c-1; research 15 finding 9: the ceiling was a lifetime total, so after
 * it every model call was refused for good). A reason is required and the reset is recorded with the old total, the same way an
 * override is. The call counter is left alone. Returns the total that was cleared.
 */
export function resetBudget(reason: string): { previousTotalUsd: number } {
  if (!reason || reason.trim() === "") throw new Error("Budget reset rejected: a reason is required.");
  ensureBudgetTable();
  const previous = readBudgetRow().total_spent_usd;
  withSqliteRetry(() => {
    getDb().run(`UPDATE budget_state SET total_spent_usd = 0, updated_at = ? WHERE repo_id = ?`, [new Date().toISOString(), getProjectId()]);
  }, "budget_reset");
  recordOverrideAudit("BudgetReset", reason, `Budget reset: cleared $${previous.toFixed(4)} spent of a $${getCeiling().toFixed(2)} ceiling`);
  return { previousTotalUsd: previous };
}

const PRICE_PER_1M_USD: Record<"low" | "high", { input: number; output: number }> = {
  low: { input: PRICE_PER_1M_INPUT_USD, output: PRICE_PER_1M_OUTPUT_USD },
  high: { input: 1.25, output: 5.00 },
};

// Applies a cost delta to the current repo's budget_state row and returns
// the new running total. Shared by recordUsage/recordProviderUsage, which
// previously duplicated this whole read-modify-write block (see audit
// finding 2.6) — only how `actualCost` itself gets computed differs
// between them, which each caller still does on its own before calling in.
function applyCostDelta(actualCost: number, reservedCost: number): number {
  const delta = actualCost - reservedCost;
  return withSqliteRetry(() => {
    const db = getDb();
    const repoId = getProjectId();
    if (reservedCost > 0) {
      db.run(
        `UPDATE budget_state
         SET total_spent_usd = total_spent_usd + ?, updated_at = ?
         WHERE repo_id = ?`,
        [delta, new Date().toISOString(), repoId]
      );
    } else {
      db.run(
        `UPDATE budget_state
         SET total_spent_usd = total_spent_usd + ?, calls = calls + 1, updated_at = ?
         WHERE repo_id = ?`,
        [actualCost, new Date().toISOString(), repoId]
      );
    }
    const row = db.query(`SELECT total_spent_usd FROM budget_state WHERE repo_id = ?`).get(repoId) as
      | { total_spent_usd: number }
      | null;
    return row?.total_spent_usd ?? actualCost;
  }, "budget");
}

export function recordUsage(
  usage: { promptTokenCount?: number; candidatesTokenCount?: number } | undefined,
  tier: "low" | "high" = "low",
  reservedCost = 0
): void {
  ensureBudgetTable();
  const inputTokens = usage?.promptTokenCount ?? 0;
  const outputTokens = usage?.candidatesTokenCount ?? 0;
  const price = PRICE_PER_1M_USD[tier];
  const actualCost = (inputTokens / 1_000_000) * price.input + (outputTokens / 1_000_000) * price.output;

  const newTotal = applyCostDelta(actualCost, reservedCost);

  const ceiling = getCeiling();
  say(
    `  [cost] +$${actualCost.toFixed(5)} — running total $${newTotal.toFixed(4)} / $${ceiling.toFixed(2)} ceiling`
  );
}

export function recordProviderUsage(
  usage: { inputTokens: number; outputTokens: number; cachedInputTokens?: number },
  provider: string,
  tier: "low" | "high" = "low",
  reservedCost = 0
): void {
  ensureBudgetTable();
  const { costOfUsage } = require("./providers") as typeof import("./providers.js");
  const { costUsd: actualCost, known } = costOfUsage(provider, tier, usage);

  const newTotal = applyCostDelta(actualCost, reservedCost);

  const ceiling = getCeiling();
  say(
    `  [cost:${provider}] +$${actualCost.toFixed(5)}${known ? "" : " (estimate)"} — running total $${newTotal.toFixed(4)} / $${ceiling.toFixed(2)} ceiling`
  );
}

/**
 * Providers that made recorded model calls in this repository but have no vendor price on file (WP-1.3), so their share of the
 * spend is an estimate. Read from the call log, which names the provider of every call; empty when nothing was logged.
 */
export function getPriceUnknownProviders(): string[] {
  try {
    const { priceIsKnown } = require("./providers") as typeof import("./providers.js");
    const rows = getDb().query(`SELECT DISTINCT provider FROM llm_call_log`).all() as Array<{ provider: string }>;
    return rows.map((r) => r.provider).filter((id) => !priceIsKnown(id)).sort();
  } catch {
    return [];
  }
}

export function getBudgetSnapshot(): { totalSpentUsd: number; ceiling: number } | null {
  try {
    const state = readBudgetRow();
    return { totalSpentUsd: state.total_spent_usd, ceiling: getCeiling() };
  } catch {
    return null;
  }
}

function ensureSavingsTable(): void {
  const db = getDb();
  db.run(`
    CREATE TABLE IF NOT EXISTS savings_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      call_type TEXT NOT NULL,
      actual_cost_usd REAL NOT NULL,
      counterfactual_cost_usd REAL NOT NULL,
      delta_usd REAL NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  // WP-1.3: whether the provider's price was a vendor figure (1) or the generic fallback (0). Rows from before this column stay
  // NULL: their provider was not recorded, so they are not labelled either way.
  const cols = db.query(`PRAGMA table_info(savings_ledger)`).all() as { name: string }[];
  if (!cols.some((c) => c.name === "price_known")) db.run(`ALTER TABLE savings_ledger ADD COLUMN price_known INTEGER`);
}

export function recordSavings(
  call: import("./router.js").RoutingCall,
  decision: import("./router.js").RoutingDecision,
  usage: { inputTokens: number; outputTokens: number; cachedInputTokens?: number },
  provider: string
): void {
  const HIGH_ELIGIBLE: import("./router.js").RoutingCall[] = ["intent_refinement", "escalation"];
  if (!HIGH_ELIGIBLE.includes(call) || decision.tier !== "low") {
    return;
  }

  ensureSavingsTable();
  const { costOfUsage } = require("./providers") as typeof import("./providers.js");
  const { costUsd: actualCost, known } = costOfUsage(provider, "low", usage);
  const counterfactualCost = costOfUsage(provider, "high", usage).costUsd;
  const delta = counterfactualCost - actualCost;

  if (delta <= 0) return;

  withSqliteRetry(() => {
    const db = getDb();
    db.run(
      `INSERT INTO savings_ledger (call_type, actual_cost_usd, counterfactual_cost_usd, delta_usd, created_at, price_known)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [call, actualCost, counterfactualCost, delta, new Date().toISOString(), known ? 1 : 0]
    );
  }, "savings_ledger");
}

export interface SavingsSummary {
  totalSavingsUsd: number;
  callCount: number;
  /** Rows in the window computed from the generic fallback price (WP-1.3). When above 0 the total is partly an estimate. */
  estimateCount?: number;
}

export function getSavingsSummary(windowDays: number): SavingsSummary {
  try {
    ensureSavingsTable();
    const db = getDb();
    const since = new Date(Date.now() - windowDays * 86_400_000).toISOString();
    const row = db
      .query(
        `SELECT COALESCE(SUM(delta_usd), 0) as total, COUNT(*) as count, COALESCE(SUM(CASE WHEN price_known = 0 THEN 1 ELSE 0 END), 0) as est
         FROM savings_ledger WHERE created_at >= ?`
      )
      .get(since) as { total: number; count: number; est: number } | null;
    return { totalSavingsUsd: row?.total ?? 0, callCount: row?.count ?? 0, estimateCount: row?.est ?? 0 };
  } catch {
    return { totalSavingsUsd: 0, callCount: 0 };
  }
}

export interface SavingsEventRow {
  localSeq: number;
  callType: string;
  deltaUsd: number;
  occurredAt: string;
}

/** Local savings events with id above `afterId`, oldest first. Feeds the event-ID sync (savings_sync.ts). */
export function listSavingsEventsAfter(afterId: number, limit: number): SavingsEventRow[] {
  try {
    ensureSavingsTable();
    const rows = getDb()
      .query(`SELECT id, call_type, delta_usd, created_at FROM savings_ledger WHERE id > ? ORDER BY id ASC LIMIT ?`)
      .all(afterId, limit) as { id: number; call_type: string; delta_usd: number; created_at: string }[];
    return rows.map((r) => ({ localSeq: r.id, callType: r.call_type, deltaUsd: r.delta_usd, occurredAt: r.created_at }));
  } catch {
    return [];
  }
}
