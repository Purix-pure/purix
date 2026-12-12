# The MCP tool surface: size, limits and change policy

Written in Phase 4 (WP-4.2 and WP-4.8), 2026-12-05. The **policy text in section 3 is a proposal and needs Mian's approval** (WP-4.8).

## 1. What the tool list costs an agent

Measured offline with `node --import tsx scripts/measure-mcp-surface.ts` (no model call). The token column is the repo's own heuristic of 3.5 characters per token (`estimateTokens` in core). It is not a provider tokenizer and tends to over-count; WP-1.4's calibrated counter does not exist yet, so treat the figures as a trend, not a bill.

| | Characters | ~Tokens |
|---|---|---|
| Tool list before WP-4.2 (15 tools) | 11,314 | 3,233 |
| Tool list after WP-4.2 | 11,929 | 3,409 |
| Tool list after WP-4.1 (output schemas on 5 tools, provisional) | 13,993 | 3,998 |
| Server instructions (before / after WP-4.1) | 1,202 / 1,449 | 344 / 414 |

Largest tools after WP-4.1, by ~tokens: `purix_change` 495, `purix_modify` 441, `purix_ingest` 352, `purix_create` 330, `purix_remember` 311. The command prints every tool.

WP-4.2 added 615 characters (about 176 tokens). `mcp_status_budget.test.ts` keeps names, descriptions and schemas under 3,000 tokens with 10% headroom; the first draft of WP-4.2 used `examples` on ten inputs and broke that headroom, so examples are kept to `componentId` (change, modify), `target` and `purpose`. The limits and descriptions were not shortened.

## 2. Input limits

One table, `packages/mcp-server/src/input_limits.ts`. The `maxLength` a client sees in the schema and the limit the server enforces are the same number: the server reads the declared schema, so they cannot drift. A longer string is refused before any handler runs, with an error naming the field and the limit.

| Input | Limit | Source |
|---|---|---|
| change `intent` | 4000 | already enforced |
| modify `instruction` | 4000 | equals the change-set step limit |
| component id or name | 200 | decision (WP-4.2) |
| find `query` | 1000 | decision |
| index `path`, ingest `diffFilePath` | 1024 | decision |
| adopt `target` | 500 | decision |
| approval id | 64 | decision |
| ingest `sourceAgent` | 100 | decision |
| audit `since` | 64 | decision |
| tools `purpose` | 200 | decision |
| request_install `toolId` | 60 | already enforced |
| request_install `reason` | 200 | already cut to 200 by the handler, which still cuts rather than refuses |
| remember `note` | 500 | already enforced; the handler still answers `too_long` itself |
| a language name / languages per call | 40 / 20 | name already enforced; count is a decision |

`languages` is an array in both `purix_index` and `purix_tools_plan`. `purix_index` still accepts the old comma-separated string (up to 400 characters).

The "decision" limits are not measured against real use. They are generous on purpose; change one by editing the table and following section 3.

## 2b. Output schemas (WP-4.1, provisional until PD-10)

`purix_change`, `purix_modify`, `purix_create`, `purix_ingest` declare `status` (`applied`, `held_for_approval`, `refused`, `dry_run`, `failed`), optional `approvalId`, `notTested`, `notChecked`, and `covers`. `purix_approval_status` declares `state` (`pending`, `approved`, `denied`, `used`, `expired`, `invalid`, `not_found`). Every result of these tools, errors included, carries a valid `status`/`state`, because SDK clients validate any `structuredContent` against the declared schema. An error reads `failed`; a call that recorded no outcome reads `refused`. The schemas are in `output_schemas.ts`, the verdicts in `outcome.ts`; a test preload checks every real result in the suite. Adding the schemas cost about 2,000 characters (about 570 tokens) of tool list.

## 3. Change policy (proposed; needs approval)

**Breaking changes** (need a CHANGELOG line, a version bump of the next version that can carry one, and a note in the commit that the fingerprint changed):
- removing or renaming a tool, or an input or output field
- narrowing an input: a smaller `maxLength`, a new `maxLength` on a field that had none, a new `required` field, fewer enum values
- adding, changing, removing or re-meaning a `status` value (an agent may switch on it), or changing a field's type

**Additive changes** (need a CHANGELOG line and the fingerprint file updated; no version bump beyond the normal release):
- a new tool, a new optional input, a new output field, a new enum value in an *input*
- a clearer description or an added `examples`

**Deprecation:** a deprecated tool keeps working for one minor version, says so in its description, and is named in the CHANGELOG.

**Pinned surface:** `docs/mcp-fingerprint.txt` holds the tool-surface fingerprint (the server also returns it in `tools/list` `_meta`). `surface_policy.test.ts` fails when the two differ, so an accidental change cannot ship. An intended change updates the file, adds a history line saying why, and follows the rules above.

**Honest note on WP-4.2 itself.** By these rules WP-4.2 is a breaking change: it narrows inputs that were unbounded. It was made because an unbounded string lets one argument fill an agent's context. If any version was ever published (PD-1), a one-line CHANGELOG entry is the whole cost; the entry is written.

## 4. Determinism and caching

`tools/list` is sorted by name and carries no timestamp; two calls return identical bytes (`surface_policy.test.ts`). The 1.x SDK in use (1.32.1) does not support the `ttlMs` and `cacheScope` list hints the new MCP revision defines (WP-4.0 found this), so they are **deferred** until the SDK move.
