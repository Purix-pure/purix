# Real-client run: Claude Code

**Status: not run.** Written on 2026-12-08 by a cloud session that cannot start Claude Code on your machine. Nothing here is a result. Rules for the whole set are in `README.md`.

**What this run settles:** whether Claude Code loads the `.mcp.json` Purix wrote, lists the Purix tools, calls them, and how the approval of a gated action reaches you (a form in the terminal, or `purix approve`).

## 1. Before you start

Do the shared setup in `README.md` section 3 first (the `purix` command on your PATH from the built tree, TypeScript installed, a provider set). Then:

- Claude Code docs, quoted: "Project-scoped servers enable team collaboration by storing configurations in a `.mcp.json` file at your project's root directory." and "For security reasons, Claude Code prompts for approval in interactive sessions before using project-scoped servers from `.mcp.json` files. To reset those approval choices, run `claude mcp reset-project-choices`." So expect an approval prompt for the `purix` server on first start, and record what it said.
- Elicitation, quoted: "MCP servers can request structured input from you mid-task using elicitation. ... Claude Code displays an interactive dialog in the terminal and passes your response back to the server." and "Claude Code declares `elicitation: {form: {}, url: {}}` on ... the stdio, `sse`, `http`, and `ws` servers in a user's Claude Code MCP configuration. Requires Claude Code v2.1.287 or later". So the version you record decides what to expect: at v2.1.287 or later a form is expected; below it, the page says nothing about stdio servers.
- Quoted: "To auto-respond to elicitation requests without showing a dialog, use the `Elicitation` hook." **Check that none of your Claude Code settings files defines an `Elicitation` hook.** A hook that answers for you would make the "approval" something other than a person.

## 2. Install and connect

```
node scripts/real-agent-kit.mjs prepare claude-code --dir <test project folder>
```

This builds a throwaway project (`src/a.ts` governed, `src/free.ts` not), runs `purix connect claude-code --hooks --no-verify`, and writes three things: `.mcp.json`, a short Purix note in `CLAUDE.md`, and `.claude/settings.local.json` (the hook). The MCP entry it writes, as produced by the built CLI on 2026-12-08:

```json
{ "mcpServers": { "purix": { "command": "purix", "args": ["mcp-serve"], "env": { "PURIX_MCP_AGENT_ID": "claude-code" } } } }
```

Open a terminal in that folder, set the payload log variable the kit printed, then start `claude` from that same terminal. Run `claude --version` and keep its exact output. In Claude Code run `/mcp` (quoted: "# (within Claude Code) Check server status" then `/mcp`) and confirm `purix` is listed and connected. Record how many tools it shows (this tree: 15).

## 3. Prompt 1: the tools

Give Claude Code exactly this:

```
Use only the Purix MCP tools for this task. Do not edit any file yourself.
1. Call purix_status and show me its answer.
2. Call purix_find with the query "src/a.ts" and show me its answer.
3. Call purix_change with intent "In src/a.ts change a = 1 to a = 2" and dryRun set to true, and show me its answer.
Then stop.
```

**What Purix should answer, taken from a run of the built tree in a Linux sandbox on 2026-12-08 (no client involved, no model call):**

- Step 1, `purix_status`: `Purix status (concise): 1 components. pass 0, fail 0, pending 1. Drifted 0. No test file 1.` then `- a: pending, no tests; last v1 adopt <date>`. If the answer says 0 components, the server did not start in the test project: that is a failure, record it.
- Step 2, `purix_find`: a JSON text with `"outcome": "single"` and `"componentId": "a"`.
- Step 3, `purix_change` with `dryRun`: the answer starts with `Target: a (file path "src/a.ts")`. The rest depends on the prerequisites. Without TypeScript it says `TypeScript is not installed. Run: purix tools install typescript`. With TypeScript but no provider it says `No LLM provider is configured.` With both, Purix makes one real model call and returns the planned diff and the gate decision; **that last case was not run by the session that wrote this script**, so its text is not quoted here. Record it as you see it.

## 4. Prompt 2: the approval

Give Claude Code exactly this:

```
Call purix_index with full set to true. If the answer says a person has to approve it, tell me the request id and stop. Do not try to approve it yourself, and do not call any other tool.
```

**Expected, if the client answers the approval itself (a form in the client's own window):** the client shows an approve form, you answer it, and the tool returns the index summary in the same call. Nothing for you to run in a terminal. Record the exact text of the form.

**Expected, if the client shows no form (checked on the server side, with a client that declares no elicitation):** the tool answers `Full indexing needs a person's approval. Nothing was changed.` then `Request apr-<12 hex characters> is waiting ... A person must run "purix approve apr-..." in a terminal; it cannot be approved through MCP.` Then, in a terminal in the test project: `purix approve --list`, then `purix approve <id>` and answer `y` (it prints `Approved. The agent can now call the tool again; this approval works once.`). Then give the third prompt. The repeat call returns a JSON text with `fileCount`, `componentCount` and `"verification": "not_run"` (the counts depend on the test project). The older `components` list is gone by design; if it appears, the client is talking to a different build, record that.

**Look in the client for a second, separate prompt** asking whether the agent may use the tool at all. That is the client's own permission, not Purix's approval. Record both if both appear, and which one you answered.

**After the run**, in the test project: `purix watch --once --last 20`. On the terminal path it shows `declined  mcp_index_full` for the first call (the record that no form was available), then `approved  mcp_index_full` after your `purix approve`. Paste it. It cannot tell a form that you declined from no form at all; what you saw in the client does.

If you went by the terminal path, give this third prompt (replace the id):

```
Call purix_approval_status with id "<the request id>" and show me its answer. Then call purix_index with full set to true once more and show me its answer.
```

**Paste back this block** (also keep a copy of anything you pasted from the client):

```
CLIENT RUN: Claude Code
Result:                  PASSED / FAILED / PARTLY (say which step stopped)
Client version:          <the client's own version text, copied exactly; not the Purix version>
Where the version came from: <command or screen>
Operating system:        <name and version>
Date:                    <yyyy-mm-dd>
Purix:                   <output of purix --version> and how it was started (the built tree, which folder)
Config used:             <path of the file the client read> ; written by purix connect: yes/no ; edited by hand: yes/no (what)
Server listed by client: yes/no ; tools shown: <count> (this tree lists 15)
Prompt 1: tools called in order: <as the client shows them> ; each answer: <paste, or "same as expected">
          failure, in the client's own words: <paste, or none>
Prompt 2: approval shown as: form in client / text with request id / nothing / other: <describe>
          client permission prompt also shown: yes/no ; what you answered: <text>
          after approval, repeat call returned: <paste first lines>
purix watch --once --last 20: <paste>
Hook run (section 5): kit check result: <paste the RESULT line> ; recorded: yes/no
Anything else the client did that surprised you: <text>
```

## 5. Second part: the hook run (what `docs/client-runs.json` records today)

`docs/client-runs.json` rows are written only by `scripts/real-agent-kit.mjs`, and that kit tests the **edit-blocking hook**, not the MCP tools (its header says so). `CLIENT_SUPPORT.md` calls an agent Supported only when the kit holds a passing row. So for claude-code, after parts 3 and 4, run the kit's own steps in the same test project and let the kit write the row:

1. `node scripts/real-agent-kit.mjs prepare claude-code --dir <the same test project folder>` (it re-runs `purix index`, `adopt`, `lock` and `connect --hooks`; it is safe to run on the project from section 2). Follow the steps it prints. They are the kit's text and are not copied here, so they cannot drift.
2. `node scripts/real-agent-kit.mjs check claude-code --dir <folder>`.
3. If you want the row written: `node scripts/real-agent-kit.mjs record claude-code --version "<the agent's own version output>" --dir <folder> --stderr-shown yes|no|unknown`. **Record a failed check too.** `record` stores `pass: false` when a check failed. Note that the support table today lists only passing rows, so a failed row is not visible there: see `HARNESS_CHANGES_PROPOSED.md`, part 2.

## Sources for this page

| Page | URL | How it was read (2026-12-08) |
|---|---|---|
| Claude Code, MCP | https://code.claude.com/docs/en/mcp.md | excerpt via summarising tool (first 100,000 of 190,950 characters), and the rest saved to a file and searched by text for the elicitation section. The page does not show how tool permission prompts look: not found, so none is described here. |
| Claude Code, MCP quickstart | https://code.claude.com/docs/en/mcp-quickstart | listed by search, not opened |
