# Approval over MCP: one design for three kinds of client (WP-4.5, design only)

**Status: proposal. It stops here for Mian's approval; no code was written.** Facts about the 2026-07-28 revision come from the WP-4.0 spike (`docs/MCP_SPIKE-2026-12-05.md`), not from my own reading of the specification. Facts about Purix come from the code files named below.

## 1. How approval works today

Both paths are in `packages/mcp-server/src/server.ts` (`requireGatedApproval`, `createElicitor`) and `packages/core/src/approvals/pending.ts`.

- **Elicitation.** If the client declared form-mode elicitation, Purix asks it (`elicitInput`, an `approve` checkbox, `ELICIT_TIMEOUT_MS`). An accept sets nothing but "this call may proceed"; no approval record is written. It is recorded as a `confirm_response` event whose reason is `mcp_elicitation_accepted`, `mcp_elicitation_declined`, `mcp_elicitation_error` or `mcp_no_elicitation_support`.
- **Approval id.** With no working elicitation, Purix writes a pending request and returns its id (`apr-` plus 12 hex characters, from `randomBytes(6)`). A person runs `purix approve <id>` in a terminal. The agent can read the state through `purix_approval_status` but nothing on the MCP surface can change it. The record is signed with HMAC-SHA256 under `approval.key` (32 random bytes in the user folder, outside the project), is single-use (exclusive-create marker), is bound to the call (hash of tool, checkpoint, component and canonical arguments) and lasts 30 minutes. Each step is a governance event: `requested`, `approved` or `denied`, `consumed`.
- **Stated limit** (`pending.ts` header, D-20): an agent running as the same operating-system user can read the key and a terminal. The design below does not claim to remove that.

## 2. The three client classes

| Class | Client can | Who can approve | Where it is recorded |
|---|---|---|---|
| **A. elicitation** | answers a server-initiated form (2025 protocol) | the person, in the client's own UI | `confirm_response` event, reason `mcp_elicitation_accepted` / `declined` / `error`. Unchanged. |
| **B. `input_required`** | answers a result of type `input_required` by calling the tool again with the answers (2026-07-28 protocol; needs the v2 SDK) | see section 3: not by an answer alone | see section 4 |
| **C. neither** | nothing | the person, in a terminal, with `purix approve <id>` | signed approval record plus governance events. Unchanged. |

**Rule that never changes:** class C must keep working exactly as today. Approval must never depend on a feature only some clients have.

## 3. The one real risk with class B

In class A the question travels server to client, and a conforming client puts it in front of a person. In class B the "answer" arrives as ordinary arguments of a retried `tools/call`. Any code that can call the tool can fabricate those arguments, including an agent loop, which can send `approve: true` in the retry itself. So an `input_required` answer **cannot by itself count as a human approval**, whatever is signed in `requestState`.

What signing `requestState` does give (the v2 SDK ships `createRequestStateCodec`: HMAC-SHA256 with expiry and a `bind` callback; its own comment says the state is attacker-controlled on re-entry and the SDK applies no protection on its own): the state the client echoes back cannot be altered or replayed for a different call. It does not prove who answered.

**Proposal.**
1. For a gated action, an `input_required` answer is **not accepted as approval.** Purix creates the same pending approval record as class C and returns `input_required` only as a convenient way to say "waiting for a person" with the approval id. The person still approves with `purix approve <id>`.
2. `requestState`, if used, carries only `{approvalId, actionKey, expiresAt}` under an HMAC keyed from `approval.key` (the key already used for approval records), with the `bind` callback set to the actionKey so it only works for the same call. It is a convenience for finding the record again; the record, not the state, is the authority.
3. `input_required` is used for what it is safe for: asking the agent for a missing **non-approval** input (for example choosing among the candidate components `purix_change` already returns).
4. Test required before any code: an agent-supplied value can never produce an `accept`, on every path (the plan's own rule).

An alternative (accepting a class-B answer when the client proves a human answered) needs a signal the protocol does not give, so I do not propose it.

## 4. What the audit trail records for each path

| Path | Events |
|---|---|
| A, accepted | `confirm_response` `approved: true`, reason `mcp_elicitation_accepted` |
| A, declined or failed | `confirm_response` `approved: false`, reason `mcp_elicitation_declined` or `mcp_elicitation_error` |
| B | the same governance events as C (`requested`, then `approved`/`denied` by the terminal, then `consumed`), plus a `confirm_response` with a new reason `mcp_input_required_waiting` when Purix returned `input_required` |
| C | `requested`, `approved` / `denied`, `consumed` (unchanged), and `confirm_response` reason `mcp_no_elicitation_support` |

## 5. Not decided here

- Whether to move to the v2 SDK at all (WP-4.0 recommends deciding that as its own package before about late January 2027). Class B needs it; nothing else in this design does.
- The WP-4.0 open question 4 (does the legacy shim really serve an `input_required` result to a 2025 client through elicitation?) was not run. If it does, a 2025 client could meet the new path through its elicitation UI, and the section 3 rule must be re-checked for that case.
- Removing elicitation is out of scope.

## 6. Done when (implementation, a second report)

`mcp_approval_and_paths.test.ts` and `mcp_elicitation_roundtrip.test.ts` pass unchanged; one new test per new path; one test that an agent-supplied value never produces an accept.
