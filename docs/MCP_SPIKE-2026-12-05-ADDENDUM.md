# MCP SDK spike, addendum (WP-4.9 step 1)

Date: 2026-12-06. Answers the four cells `docs/MCP_SPIKE-2026-12-05.md` left as "not established" or "not tested". Shipped code is unchanged. Two throwaway scripts were added under `scripts/spikes/`: `mcp-spike-addendum-server.mjs` and `mcp-spike-addendum.mjs`. The v2 packages (`@modelcontextprotocol/server` and `client` 2.4.0, `zod` 4.6.7) were installed **outside the repository**; the repo's `package.json` and lockfile do not list them. Node v22.23.5. The run output is the `addendum-run.json` produced by `mcp-spike-addendum.mjs` (run 2026-12-06T20:34:08Z); the relevant parts are quoted below.

No real agent client was started, and no model was called. Section 4 is reading, not testing.

## Answers in short

| # | Cell | Answer | Basis |
| --- | --- | --- | --- |
| 1 | Does `serveStdio` add `server/discover` to a hand-written low-level `Server`? | **Yes**, in the one configuration tried (a `Server` with only `tools/list` and `tools/call` handlers, created inside the `serveStdio` factory). | Run |
| 2 | Does the legacy shim serve `input_required` to a 2025 client? | **No.** A 2025 client never sees `input_required`. The shim turns it into a server-to-client `elicitation/create` request, then returns the final result; if the client did not declare elicitation, the call returns `isError: true`. A 2026 client does get `resultType: "input_required"`. | Run |
| 3 | Where does `@modelcontextprotocol/server` 2.4.0 use `tasks/update`? | **Only in a table** that says which body field the `Mcp-Name` header must mirror, plus the check that uses that table. No handler for `tasks/update` was found. | Source reading |
| 4 | Which clients in `docs/CLIENT_SUPPORT.md` have moved to or pin 2026-07-28? | **One has a first-party statement that it moves by default: Claude Code.** One has a first-party statement that it has not (Cursor, September 2026). The other 20 are "not established" here. No client was run. | Pages read, see section 4 |

## 1. `server/discover` on a low-level `Server`

Script: `scripts/spikes/mcp-spike-addendum-server.mjs` with `MODE=lowlevel`. It builds `new Server(info, { capabilities: { tools: {} } })`, sets handlers for `tools/list` and `tools/call` only, and returns it from the `serveStdio(...)` factory. Nothing in the script registers `server/discover`.

A raw JSON-RPC client (`mcp-spike-addendum.mjs`) sent `server/discover` and got:

```
"discover": { "result": { "supportedVersions": ["2026-07-28"], "capabilities": {"tools": {}},
  "resultType": "complete", "ttlMs": 0, "cacheScope": "private",
  "_meta": {"io.modelcontextprotocol/serverInfo": {"name": "wp-4-9-probe", "version": "0"}} }, "jsonrpc": "2.0", "id": 1 }
```

A `tools/list` carrying `_meta["io.modelcontextprotocol/protocolVersion"]: "2026-07-28"` came back with `resultType: "complete"`, `ttlMs: 0`, `cacheScope: "private"`. A 2025-era `initialize` on the same server answered `protocolVersion: "2025-11-25"` and `tools/call` worked (`ok (era legacy)`).

What this does not show:
- The `Server` here is the 2.4.0 class, not the 1.x class Purix's `server.ts` extends. Moving `server.ts` is step 3 and was not started. This run says the **v2** low-level class works behind `serveStdio`; it does not say Purix's code would work unchanged. The factory shape (`serveStdio(() => server)`) differs from 1.x `server.connect(transport)`.
- `ttlMs: 0` and `cacheScope: "private"` are defaults the package filled in. Setting real values for WP-4.8 was not tried.
- Where in the package the handler is added: the source defines `"server/discover"` request handling (`src-DdvbAHrR.mjs:3156`, `:3195`, `:3250`) and `serveStdio` has a "probe-discard path" (`stdio.mjs`, "DISCARD_ANSWER_TIMEOUT_MS"). I did not trace the full path; the run is the evidence, not the reading.

## 2. Legacy shim and `input_required`

Script: `MODE=mcp`. An `McpServer` tool `ask` returns `inputRequired({ inputRequests: { confirm: inputRequired.elicit({ message: "Proceed?", requestedSchema }) } })` until `inputResponses.confirm` arrives.

| Client | What it sent | What came back |
| --- | --- | --- |
| 2025 client declaring `elicitation` | `initialize` 2025-11-25, then `tools/call ask` | The server **sent the client** `{"method": "elicitation/create", "message": "Proceed?"}`; after the probe client answered, `tools/call` returned `"answered confirm=true (era legacy)"`. No `input_required` on the wire to the client. |
| 2025 client **not** declaring `elicitation` | same | `isError: true`, text `"Cannot request input 'confirm' (elicitation/create): the client on this 2025-era connection did not declare the required capability"`. |
| 2026 client | `tools/call` with `_meta` protocolVersion 2026-07-28 | `"resultType": "input_required"` with `inputRequests.confirm` = `elicitation/create` form, `requestedSchema` `{confirm: boolean}`. |

The mechanism is `LegacyInputRequiredShim.fulfill` (`mcp-oHn3ureC.mjs:676`), which loops up to `maxRounds` and fails with `inputRequiredRoundsExceededMessage` when exceeded. That cap was not tested.

Consequence for WP-4.5: on v2 a Purix approval written as `inputRequired` reaches a 2025 client as an ordinary elicitation round trip, which is how Purix's 1.x server asks today. A 2025 client that does not declare elicitation gets an error result, not the existing "held for approval" text. That is a behaviour difference to design for; the shim does not remove it.

## 3. `tasks/update` in `@modelcontextprotocol/server` 2.4.0

`grep -rn "tasks/update"` over `dist/` (the `.map` files excluded) finds it in `src-DdvbAHrR.mjs` (lines 5035, 5046, 5109) and the `.cjs` twin, and nowhere else in the server package. The client package has it in the same kind of table (`src-CeKsbNLO.mjs:4704-4715`).

Quoted from `src-DdvbAHrR.mjs:5030-5047`:

```
* The methods whose body carries a `params.name` / `params.uri` /
* `params.taskId` value the `Mcp-Name` header must mirror, and which body
* field supplies it. The core rows come from SEP-2243 § Standard Request
* Headers (`Required For` column); the `tasks/*` rows come from SEP-2663's
* Streamable HTTP binding ("the client MUST set the `Mcp-Name` header to the
* value of `params.taskId`" for `tasks/get` / `tasks/update` /
* `tasks/cancel`, ...
const MCP_NAME_HEADER_SOURCE = {
	"tools/call": "name", "prompts/get": "name", "resources/read": "uri",
	"tasks/get": "taskId", "tasks/update": "taskId", "tasks/cancel": "taskId"
};
```

and at `:5109-5116` a validation rule: the request is refused when the `Mcp-Name` header is absent, or disagrees with `params.taskId`, for `tasks/get`, `tasks/update` and `tasks/cancel`.

The same file's request-schema tables list `tasks/get`, `tasks/result`, `tasks/list`, `tasks/cancel` (lines 2206-2209, 2264-2267) but not `tasks/update`. So: 2.4.0 knows the header rule for `tasks/update`, and has no schema or handler for it that I found. `grep` for the string `io.modelcontextprotocol/tasks` in the same `dist/` returned nothing. I did not run a tasks call. This confirms the spike's "do not plan on tasks" and adds that `tasks/update` specifically is header plumbing only.

## 4. Client pins to 2026-07-28

`docs/CLIENT_SUPPORT.md` lists 22 clients (its harness run is dated 2026-11-13; only OpenCode is marked "Supported", from a run dated 2026-11-03). I read first-party pages where I could reach them. **I ran none of these clients.** Pages are dated by the fetch note, not the vendor.

Reading rule for this section: wording that reached me through WebFetch (a summarising tool) is marked **(summarised)**. I re-read the Claude Code runtimes section a second time with a different prompt; the two returns agree word for word, but both are still through the tool. The `MCP_PROTOCOL_NEGOTIATION` and `MCP_SDK_GENERATION` rows of the env-vars page I read from a stored copy of the page text (not summarised).

| Client | What I found | Source and date | Verdict |
| --- | --- | --- | --- |
| Claude Code | "The v2 runtime is the same code on MCP TypeScript SDK 2.0, which adds MCP protocol revision 2026-07-28." v2 is used "on Claude Code v2.1.232 or later" in sessions that fetch feature flags and "by default on Claude Code v2.1.274 or later" in sessions that do not. On v2 it "Asks HTTP, stdio, and claude.ai connector servers whether they support the newer revision and uses it with those that do." `MCP_SDK_GENERATION` "Pin which MCP client runtime ... `v1` ... or `v2`". `MCP_PROTOCOL_NEGOTIATION` "Set `legacy` to keep every server on the earlier handshake, or `auto` to probe ... Unset, Claude Code probes them but can skip some servers." Also: "Anthropic can keep a specific server on the earlier protocol ... with a feature flag." | `code.claude.com/docs/en/mcp` (summarised, read twice), `code.claude.com/docs/en/env-vars` (stored text) | **Moves by default, with a documented opt-out; the user can pin v1 or v2.** A server that only speaks 2026-07-28 is reachable; a 2025-only server is too, because it connects "as v1 does". |
| Cursor | Staff reply, 21 Sep 2026: "Cursor’s MCP client currently speaks the 2025-11-25 revision and earlier"; "Cursor currently supports MCP protocol revisions 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05 for remote servers." 25 Sep 2026: "No timeline at the moment!" | `forum.cursor.com` thread (summarised, stored copy fetched 2026-10-26) | **Not moved as of 25 Sep 2026.** More than two months old. |
| OpenCode | An open feature request, "Support for the MCP 2026-07-28 Specification"; no maintainer comment in what I saw; state and date were not in the page text. | GitHub issue (summarised, stored copy 2026-09-27) | **Not established** (a request, not a statement). Odd next to CLIENT_SUPPORT.md calling it the one "Supported" row: that row records an install-and-load run, not a protocol revision. |
| OpenAI Codex | A merged PR "Upgrade rmcp to 3.0.0-beta.3" (28 Jul 2026) says nothing about 2026-07-28, `server/discover` or negotiation. The Codex MCP docs page was **not read** (fetch refused). | GitHub PR (summarised, stored copy 2026-10-13) | **Not established.** |
| Gemini CLI | The MCP page has no sentence about a protocol revision, 2026-07-28 or negotiation. | `geminicli.com/docs/tools/mcp-server/` (summarised) | **Not established** (silence is not a statement). |
| VS Code | No sentence states which revision VS Code supports. The page says "Sampling and roots are deprecated in MCP 2026-07-28", which is about the spec, not VS Code. | `code.visualstudio.com/api/extension-guides/ai/mcp` (summarised) | **Not established.** |
| GitHub Copilot CLI | First-party changelog **not read** (the raw file is `robots_disallowed`; the HTML page showed no entries). A third-party page says "Confirmed from version 1.0.81 (2026-08-27)". | Third-party only | **Not established** (hearsay). |
| Other 15 clients in the file | Not read. A third-party page, which I did not verify, lists Claude Desktop, Zed, Windsurf/Devin Desktop as unconfirmed and says Cline and Goose are not covered. | `mcpstepbystep.com` (third party) | **Not established.** |

Two things I looked for and did not find: a first-party Claude Desktop or claude.ai statement naming a revision (the Claude blog post only says "Support is being rolled out across Claude products"), and any client that **pins** 2026-07-28 so that a 2025-only server would be refused. Claude Code's pin variables select a runtime, not a revision-only mode. I make no claim that no such client exists.

A news report (mixed-news.com, via WebFetch) says Claude Code 2.1.292 negotiates 2026-07-28 "by default on every install" for stdio. It is a single secondary report, and I did not check it against Anthropic's changelog; I rely on the first-party docs above instead.

### What this means for Purix

- Moving the server to v2 is not required by any client I could confirm, except that Claude Code now probes stdio servers for the newer revision when it is on its v2 runtime. Both outcomes work against the 1.x server today (the spike's finding that 1.32.1 answers 2025-11-25).
- Do not read "Claude Code moved" as "all clients moved". The table above has one yes, one no, and the rest unknown.
- These pages change quickly. Re-read before relying on this after 2026-12-13.

## Repeat

```
mkdir S && cd S && npm init -y && npm install @modelcontextprotocol/server@2.4.0 @modelcontextprotocol/client@2.4.0 zod
SPIKE_V2_DIR=S node scripts/spikes/mcp-spike-addendum.mjs
```
