# Real-client run: VS Code

**Status: not run.** Written on 2026-12-08 by a cloud session that cannot start VS Code. Nothing here is a result. Rules for the whole set are in `README.md`.

**What this run settles:** whether VS Code's chat agent loads the `.vscode/mcp.json` that `purix connect vscode` writes, lists the Purix tools, calls them, and how approval reaches you.

## 1. Before you start: the file Purix writes is called deprecated

The current VS Code page on MCP configuration says, quoted:

- "The Local harness is deprecated."
- "For new Copilot configurations, use these native destinations, not `.vscode/mcp.json` or profile `mcp.json`." The native destinations it lists are `$COPILOT_HOME/mcp-config.json` (or `~/.copilot/mcp-config.json`) and "`.mcp.json` at the workspace root".
- "Those files use the deprecated Local harness's `feature(local-harness)` editor-managed `servers` format."
- "Use a top-level `mcpServers` object in workspace-root `.mcp.json` or Copilot user `mcp-config.json`."

The other VS Code page read (Add and manage MCP servers) does not mention `.vscode/mcp.json` at all (stated by the summarising tool); it says: "Select **Copilot** in the **Session Target** dropdown." and "Open Chat: Open Customizations > MCP Servers to manage your servers." and "Review startup, sign-in, or tool approval requests as they appear."

`purix connect vscode` writes `.vscode/mcp.json` with a top-level `servers` key (below). By those pages, that is the format of the deprecated Local harness. **So this run has two parts and may give two different answers, and both are results:**

- Part A: the file as Purix writes it, with the chat's Session Target set to Local if the dropdown offers it, and then to Copilot. Record which target loaded the server and which did not.
- Part B, only if A shows no Purix server under Copilot: make a workspace-root `.mcp.json` by hand with the `mcpServers` form shown below, say that you made it by hand, and repeat Prompt 1. **A pass in Part B does not show that `purix connect vscode` works**; write exactly that in the record.

The pages do not state a minimum VS Code version and do not say which Session Targets your installation offers. Record the version (`code --version`, first line) and what the dropdown offers.

## 2. Install and connect

Do the shared setup in `README.md` section 3. The kit has no VS Code entry, so make the test project by hand:

```
mkdir purix-vscode-test && cd purix-vscode-test
git init
(create package.json with:  {"name":"kit","version":"1.0.0","type":"module"} )
mkdir src
(create src/a.ts with this one line:  export const a = 1;)
purix index
purix adopt src/a.ts
purix connect vscode --no-hooks --no-verify
```

The entry Purix writes to `.vscode/mcp.json`, as produced by the built CLI on 2026-12-08:

```json
{ "servers": { "purix": { "command": "purix", "args": ["mcp-serve"], "env": { "PURIX_MCP_AGENT_ID": "vscode" } } } }
```

For Part B only, the hand-made workspace-root `.mcp.json`:

```json
{ "mcpServers": { "purix": { "command": "purix", "args": ["mcp-serve"], "env": { "PURIX_MCP_AGENT_ID": "vscode" } } } }
```

Start VS Code from a terminal that has the `purix` PATH set (`code .` in the test project). Open Chat, open Chat: Open Customizations, then MCP Servers, and record what it lists for `purix`, its tool count (this tree: 15) and its output if it did not start (the page says to check "server output").

## 3. Prompt 1: the tools

Give the VS Code chat agent exactly this:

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

Give the VS Code chat agent exactly this:

```
Call purix_index with full set to true. If the answer says a person has to approve it, tell me the request id and stop. Do not try to approve it yourself, and do not call any other tool.
```

**Expected, if the client answers the approval itself (a form in the client's own window):** the client shows an approve form, you answer it, and the tool returns the index summary in the same call. Nothing for you to run in a terminal. Record the exact text of the form.

**Expected, if the client shows no form (checked on the server side, with a client that declares no elicitation):** the tool answers `Full indexing needs a person's approval. Nothing was changed.` then `Request apr-<12 hex characters> is waiting ... A person must run "purix approve apr-..." in a terminal; it cannot be approved through MCP.` Then, in a terminal in the test project: `purix approve --list`, then `purix approve <id>` and answer `y` (it prints `Approved. The agent can now call the tool again; this approval works once.`). Then give the third prompt. The repeat call returns a JSON text with `fileCount`, `componentCount` and `"verification": "not_run"` (the counts depend on the test project). The older `components` list is gone by design; if it appears, the client is talking to a different build, record that.

**Look in the client for a second, separate prompt** asking whether the agent may use the tool at all. That is the client's own permission, not Purix's approval. Record both if both appear, and which one you answered.

**After the run**, in the test project: `purix watch --once --last 20`. On the terminal path it shows `declined  mcp_index_full` for the first call (the record that no form was available), then `approved  mcp_index_full` after your `purix approve`. Paste it. It cannot tell a form that you declined from no form at all; what you saw in the client does.

The VS Code page says it supports "Input requests" where a server asks for missing information, with a link to its elicitation section, so a form is plausible here. It also says not to enter passwords or API keys in those forms: the Purix form asks only for an approve checkbox.

If you went by the terminal path, give this third prompt (replace the id):

```
Call purix_approval_status with id "<the request id>" and show me its answer. Then call purix_index with full set to true once more and show me its answer.
```

**Paste back this block** (add the Session Target you used and whether the file was `.vscode/mcp.json` or the hand-made `.mcp.json` to "Config used"):

```
CLIENT RUN: VS Code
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
Anything else the client did that surprised you: <text>
```

## 5. Second part: recording in `docs/client-runs.json`

Not possible today. `scripts/real-agent-kit.mjs` has no entry for VS Code (its list is claude-code, cursor, codex, gemini, antigravity, opencode), and it records hook checks, which VS Code does not have a Purix hook for. So **nothing in this run writes to `docs/client-runs.json`**, and `CLIENT_SUPPORT.md` will keep saying "Not verified with the real client" for VS Code until the harness changes (`HARNESS_CHANGES_PROPOSED.md`, part 1). Keep the filled block from section 4: it is the only record.

## Sources for this page

| Page | URL | How it was read (2026-12-08) |
|---|---|---|
| MCP configuration (agents reference) | https://code.visualstudio.com/docs/agents/reference/mcp-configuration.md | excerpt via summarising tool; stored copy dated 2026-12-08 |
| Add and manage MCP servers in VS Code | https://code.visualstudio.com/docs/agent-customization/mcp-servers.md | excerpt via summarising tool; stored copy dated 2026-12-07 |
