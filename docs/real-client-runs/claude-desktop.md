# Real-client run: Claude Desktop

**Status: not run.** Written on 2026-12-08 by a cloud session that cannot start Claude Desktop. Nothing here is a result. Rules for the whole set are in `README.md`.

**What this run settles:** whether Claude Desktop loads the config Purix wrote, starts `purix mcp-serve` **in a folder that holds your test project**, lists the tools, calls them, and how approval reaches you. The last part of that sentence is the risk: Claude Desktop has only a per-user config, and the Purix server finds its project from the folder it is started in (`purix mcp-serve` has no project option). The Claude Desktop pages read for this script do not say which folder Desktop starts a server in. So the first answer to look at is whether `purix_status` lists component `a`.

## 1. Before you start

Do the shared setup in `README.md` section 3. Then note, from the MCP documentation: "Claude Desktop is available for macOS, Windows, and Linux." and the config file locations, quoted: macOS `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows `%APPDATA%\Claude\claude_desktop_config.json`. The built CLI writes the same two paths on those systems (checked in the code that supplies them; run on Linux only, where it wrote `~/.config/Claude/claude_desktop_config.json`, a location the pages read do not mention).

Quoted from the MCP page: "Before executing any file system operation, Claude will request your approval." That sentence is about that page's filesystem example. What Desktop shows for a Purix tool is for you to record.

Claude's own support page for local servers (`support.claude.com` article 10949351) says the opposite emphasis: it favours Desktop Extensions ("Instead of manually configuring JSON files ...") and describes the JSON file nowhere. So the JSON route below is the one the MCP project documents, and this run does not test Desktop Extensions. Say so in your record if you use anything else.

## 2. Install and connect

Make the test project by hand (the kit has no Claude Desktop entry):

```
mkdir purix-desktop-test && cd purix-desktop-test
git init
(create package.json with:  {"name":"kit","version":"1.0.0","type":"module"} )
mkdir src
(create src/a.ts with this one line:  export const a = 1;)
purix index
purix adopt src/a.ts
purix connect claude-desktop --no-hooks --no-verify
```

`connect` writes the per-user file and says which one (`wrote <path>`). Keep that path. The entry, as produced by the built CLI on 2026-12-08:

```json
{ "mcpServers": { "purix": { "command": "purix", "args": ["mcp-serve"], "env": { "PURIX_MCP_AGENT_ID": "claude-desktop" } } } }
```

**Which folder will Desktop start it in?** Not stated in the pages read. Two outcomes to try, in this order, recording each:

- A. Use the entry as written. Quit Claude Desktop completely and start it again (quoted: "completely quit Claude Desktop and restart it"). Then run Prompt 1. If `purix_status` lists component `a`, the server found the project, and you record how (it should not be able to, from the home folder; if it did, say what Desktop's start folder was, if you can tell).
- B. If `purix_status` says 0 components, the server did not find the project. That is a **recorded result for Claude Desktop** ("Purix needs a project folder and Desktop did not give it one"). Then, as a second, separate attempt, edit the entry by hand so the command cannot depend on PATH or on the start folder, and record that you did:

```json
{ "mcpServers": { "purix": { "command": "<full path of node>", "args": ["<full path of packages/cli/dist/cli.js>", "mcp-serve"], "env": { "PURIX_MCP_AGENT_ID": "claude-desktop" } } } }
```

(That still starts in an unknown folder. If it also lists 0 components, stop: the finding is that Purix cannot find its project from Claude Desktop, and the fix is a Purix change, not a setting. Do not try other tricks and do not write a project path into the entry without recording it as a hand edit.)

If the server does not start at all, read the logs. The MCP page says: Windows `%APPDATA%\Claude\logs`, macOS `~/Library/Logs/Claude`, with `mcp.log` for connections and `mcp-server-<name>.log` for the server's stderr. The support page says Windows `%LOCALAPPDATA%\Claude\logs`. **The two pages disagree about the Windows folder; look in both** and paste the lines you find, in the client's own words. Both pages mention `npx` and ENOENT only for other servers; if you see ENOENT for `purix`, record that line.

Find the version in Claude Desktop's own About or version screen and copy it exactly. The pages read do not say where that screen is: if you cannot find one, write "not shown" and do not guess.

After a restart, open the "Add files, connectors, and more" control in the message box, then Connectors, then Manage connectors, and select `purix` to see its tools (quoted from the MCP page). Record the tool count (this tree: 15).

## 3. Prompt 1: the tools

Give Claude Desktop exactly this:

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

Give Claude Desktop exactly this:

```
Call purix_index with full set to true. If the answer says a person has to approve it, tell me the request id and stop. Do not try to approve it yourself, and do not call any other tool.
```

**Expected, if the client answers the approval itself (a form in the client's own window):** the client shows an approve form, you answer it, and the tool returns the index summary in the same call. Nothing for you to run in a terminal. Record the exact text of the form.

**Expected, if the client shows no form (checked on the server side, with a client that declares no elicitation):** the tool answers `Full indexing needs a person's approval. Nothing was changed.` then `Request apr-<12 hex characters> is waiting ... A person must run "purix approve apr-..." in a terminal; it cannot be approved through MCP.` Then, in a terminal in the test project: `purix approve --list`, then `purix approve <id>` and answer `y` (it prints `Approved. The agent can now call the tool again; this approval works once.`). Then give the third prompt. The repeat call returns a JSON text with `fileCount`, `componentCount` and `"verification": "not_run"` (the counts depend on the test project). The older `components` list is gone by design; if it appears, the client is talking to a different build, record that.

**Look in the client for a second, separate prompt** asking whether the agent may use the tool at all. That is the client's own permission, not Purix's approval. Record both if both appear, and which one you answered.

**After the run**, in the test project: `purix watch --once --last 20`. On the terminal path it shows `declined  mcp_index_full` for the first call (the record that no form was available), then `approved  mcp_index_full` after your `purix approve`. Paste it. It cannot tell a form that you declined from no form at all; what you saw in the client does.

If you went by the terminal path, give this third prompt (replace the id), and run `purix approve` from a terminal **inside the test project folder**:

```
Call purix_approval_status with id "<the request id>" and show me its answer. Then call purix_index with full set to true once more and show me its answer.
```

**Paste back this block:**

```
CLIENT RUN: Claude Desktop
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

Not possible today. `scripts/real-agent-kit.mjs` has no entry for Claude Desktop (its list is claude-code, cursor, codex, gemini, antigravity, opencode), and it records hook checks, which Claude Desktop does not have a Purix hook for. So **nothing in this run writes to `docs/client-runs.json`**, and `CLIENT_SUPPORT.md` will keep saying "Not verified with the real client" for Claude Desktop until the harness changes (`HARNESS_CHANGES_PROPOSED.md`, part 1). Keep the filled block from section 4: it is the only record.

## Sources for this page

| Page | URL | How it was read (2026-12-08) |
|---|---|---|
| Connect to local MCP servers (Claude Desktop as the example) | https://modelcontextprotocol.io/docs/develop/connect-local-servers | excerpt via summarising tool; the tool reported a stored copy dated 2026-10-28 |
| Getting started with local MCP servers on Claude Desktop | https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop.md | excerpt via summarising tool; no config file location on it (stated by the tool) |
