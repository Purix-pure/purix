# Real-client run: Codex

**Status: not run.** Written on 2026-12-08 by a cloud session that cannot start Codex. Nothing here is a result. Rules for the whole set are in `README.md`.

**What this run settles:** whether Codex loads the project `.codex/config.toml` Purix wrote, lists the Purix tools, calls them, and how approval reaches you.

## 1. Before you start

Quoted from the Codex MCP page (its address redirects to `learn.chatgpt.com`): "By default this is `~/.codex/config.toml`" and "scope MCP servers to a project with `.codex/config.toml` (trusted projects only)." And from the advanced configuration page: "Codex loads project-scoped config files only when the project is trusted." and "If the project is untrusted, Codex ignores project `.codex/` layers, including `.codex/config.toml`". **Neither page says how a project becomes trusted** (stated by the summarising tool for both). So: if Codex shows no Purix server, the first thing to record is whether it asked you to trust the project and what you answered. If it never asked, say so. Do not edit `~/.codex/config.toml` to work around it without recording that you did and which line.

Approval modes, quoted: "Supported values are `auto`, `prompt`, `writes`, and `approve`." and "The `writes` mode prompts for tools that aren't marked read-only." (for `default_tools_approval_mode`). Record your setting for it, or "default" if you never set one. Elicitation: the word does not appear on the Codex MCP page. Do not expect a form; record what appears.

The kit's output also tells you to open `/hooks` in Codex and trust the Purix hook. That is a separate trust step from the project trust above. Record both.

## 2. Install and connect

Do the shared setup in `README.md` section 3 first. Then:

```
node scripts/real-agent-kit.mjs prepare codex --dir <test project folder>
```

It writes `.codex/config.toml`, a note for Codex, and `.codex/hooks.json`. The MCP entry, as produced by the built CLI on 2026-12-08:

```toml
[mcp_servers.purix]
command = "purix"
args = [ "mcp-serve" ]

  [mcp_servers.purix.env]
  PURIX_MCP_AGENT_ID = "codex"
```

Start `codex` from a terminal in the test project folder that has the payload log variable and the `purix` PATH set. Run `codex --version` and keep its exact output. In the Codex terminal screen run `/mcp` (quoted: "In the `codex` TUI, use `/mcp` to see your active MCP servers."; or `codex mcp list` for configured servers) and record what it shows for `purix` and the tool count (this tree: 15).

## 3. Prompt 1: the tools

Give Codex exactly this:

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

Give Codex exactly this:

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

**Paste back this block:**

```
CLIENT RUN: Codex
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

`docs/client-runs.json` rows are written only by `scripts/real-agent-kit.mjs`, and that kit tests the **edit-blocking hook**, not the MCP tools (its header says so). `CLIENT_SUPPORT.md` calls an agent Supported only when the kit holds a passing row. So for codex, after parts 3 and 4, run the kit's own steps in the same test project and let the kit write the row:

1. `node scripts/real-agent-kit.mjs prepare codex --dir <the same test project folder>` (it re-runs `purix index`, `adopt`, `lock` and `connect --hooks`; it is safe to run on the project from section 2). Follow the steps it prints. They are the kit's text and are not copied here, so they cannot drift.
2. `node scripts/real-agent-kit.mjs check codex --dir <folder>`.
3. If you want the row written: `node scripts/real-agent-kit.mjs record codex --version "<the agent's own version output>" --dir <folder> --stderr-shown yes|no|unknown`. **Record a failed check too.** `record` stores `pass: false` when a check failed. Note that the support table today lists only passing rows, so a failed row is not visible there: see `HARNESS_CHANGES_PROPOSED.md`, part 2.

## Sources for this page

| Page | URL | How it was read (2026-12-08) |
|---|---|---|
| Codex, Model Context Protocol | https://developers.openai.com/codex/mcp.md (redirects to https://learn.chatgpt.com/docs/extend/mcp.md) | excerpt via summarising tool; stored copy dated 2026-12-05 |
| Codex, advanced configuration | https://developers.openai.com/codex/config-advanced.md (redirects to https://learn.chatgpt.com/docs/config-file/config-advanced.md) | excerpt via summarising tool; stored copy dated 2026-12-07 |
| Codex, configuration reference | https://learn.chatgpt.com/docs/config-file/config-reference.md | not reached (the session's address list refused it) |
