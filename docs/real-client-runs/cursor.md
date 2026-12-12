# Real-client run: Cursor

**Status: not run.** Written on 2026-12-08 by a cloud session that cannot start Cursor. Nothing here is a result. Rules for the whole set are in `README.md`.

**What this run settles:** whether Cursor loads the `.cursor/mcp.json` Purix wrote, lists the Purix tools, calls them, and how approval reaches you.

## 1. Before you start: what could not be read

**Cursor's own documentation was not reached.** On 2026-12-08, four Cursor addresses (`cursor.com/docs/mcp.md`, `cursor.com/docs/context/mcp`, `docs.cursor.com/context/model-context-protocol`, `cursor.com/help/customization/mcp.md`) each answered with a redirect to a page on `docs.grok.com`. The one that was opened is titled "Model context protocol (MCP)" and is, in the summarising tool's words, "Grok Build documentation ... not Cursor's"; nothing from it is quoted here. So for Cursor every client-side statement below is **unverified against Cursor's docs**.

What is used instead is a third-party page (Grafana's setup guide for Cursor, `grafana.com`). The summarising tool reported, in its own words and not as a verbatim quote, that it gives "a global config at `~/.cursor/mcp.json`" for all projects and "`.cursor/mcp.json` in the project root" for one project, and that the screen is Cursor Settings, Tools & Integrations. One line came back as a quotation: "Green indicator = server running." That is a third party's description of some version of Cursor, not Cursor's word. Where the screen differs from it, write what the screen says.

Elicitation: not found on any page read. Do not expect a form; record what appears.

## 2. Install and connect

Do the shared setup in `README.md` section 3 first. Then:

```
node scripts/real-agent-kit.mjs prepare cursor --dir <test project folder>
```

It writes `.cursor/mcp.json`, a note for Cursor, and `.cursor/hooks.json`. The MCP entry, as produced by the built CLI on 2026-12-08:

```json
{ "mcpServers": { "purix": { "command": "purix", "args": ["mcp-serve"], "env": { "PURIX_MCP_AGENT_ID": "cursor" } } } }
```

Open the test project folder in Cursor. Start Cursor from a terminal that has the payload log variable and the `purix` PATH set (for example `cursor <folder>` if the `cursor` command is installed; if it is not, write that down and say how you started it). Find the version with `cursor --version` if that command exists, otherwise Cursor's About screen, and copy it exactly. Open Cursor's settings, find the MCP list, and record what it shows for `purix`: status, tool count (this tree: 15), and any message.

## 3. Prompt 1: the tools

Give Cursor's agent exactly this:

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

Give Cursor's agent exactly this:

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
CLIENT RUN: Cursor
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

`docs/client-runs.json` rows are written only by `scripts/real-agent-kit.mjs`, and that kit tests the **edit-blocking hook**, not the MCP tools (its header says so). `CLIENT_SUPPORT.md` calls an agent Supported only when the kit holds a passing row. So for cursor, after parts 3 and 4, run the kit's own steps in the same test project and let the kit write the row:

1. `node scripts/real-agent-kit.mjs prepare cursor --dir <the same test project folder>` (it re-runs `purix index`, `adopt`, `lock` and `connect --hooks`; it is safe to run on the project from section 2). Follow the steps it prints. They are the kit's text and are not copied here, so they cannot drift.
2. `node scripts/real-agent-kit.mjs check cursor --dir <folder>`.
3. If you want the row written: `node scripts/real-agent-kit.mjs record cursor --version "<the agent's own version output>" --dir <folder> --stderr-shown yes|no|unknown`. **Record a failed check too.** `record` stores `pass: false` when a check failed. Note that the support table today lists only passing rows, so a failed row is not visible there: see `HARNESS_CHANGES_PROPOSED.md`, part 2.

**The Cursor question the kit exists for:** the kit's header says Cursor's docs state that a response that is not valid JSON "blocks the action", and its step 3 (an edit of the ungoverned file) tests whether Cursor blocks that edit too. That statement comes from the kit's own header, not from a page read for this script, because Cursor's pages were not reached. Do not skip step 3.

## Sources for this page

| Page | URL | How it was read (2026-12-08) |
|---|---|---|
| Cursor, MCP | https://cursor.com/docs/mcp.md and three more addresses | not reached: each redirected to a Grok Build page (docs.grok.com), which is not Cursor documentation |
| Grafana, add Grafana MCP to Cursor | https://grafana.com/docs/grafana-cloud/machine-learning/mcp/clients/cursor.md | third party, excerpt via summarising tool |
