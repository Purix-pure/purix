# Context map: what enters each model call, and the cap on each block (WP-2.8)

Read from the code on 2026-12-05. Caps are estimated tokens (3.5 characters per token, `llm/context/tokens.ts`; not a tokenizer). Defaults are in `llm/context/config.ts`; each can be overridden by a `PURIX_CONTEXT_*` or `PURIX_PROJECT_CONTEXT_MAX_TOKENS` variable that `config.ts` reads. These variables are listed in `docs/ENVIRONMENT.md` (added 2026-12-07, H-4), and `env-docs-check` now finds them: it scans for a `PURIX_` name read as a property of an object, which is how `config.ts` reads its snapshot. `llm/context/context_map.test.ts` holds this table to the code: it builds each prompt at two sizes and checks that a capped block stops growing and an uncapped one grows. This package changes no cap.

Paths below are under `packages/core/src/`.

## Caps

| Block | Cap | Applied by |
| --- | --- | --- |
| Component files, sent whole | 12,000 (`fullMaxTokens`). At or below it the block is byte-identical to the legacy join. | `llm/context/focus.ts` `focusFiles` |
| Component files, over 12,000 | reduced to 6,000 (`focusedMaxTokens`), plus a closing notice sentence (not counted in the budget; the test allows 400) | `focusFiles` (guided by words in the instruction) |
| Files for repair and escalation, over 12,000 | windows around the lines the verifier named, within 75% of 6,000, the rest through `focusFiles`; the notice reserve is 160 | `llm/context/failure_windows.ts` `buildRepairFilesBlock` |
| Project notes (AGENTS.md and the like) | 500 (`projectContextMaxTokens`), whole sections only | `llm/context/project_context.ts` |
| Neighbour files | 6,000 (`neighborMaxTokens`), whole files, dependencies first | `recovery/escalate.ts` `gatherNeighborContext`, called by the callers, **not** inside the prompt functions |
| Shaped failure text (repair) | 4,400 characters, at most 8 errors shown | `verify/failure_shape.ts` `shapeFailure`, called by `recovery/heal.ts` |
| Attempt ledger (repair, escalation) | last 8 entries, 160 characters each | `recovery/repair_ledger.ts` |
| Memory lines (refine) | latest 8 entries | `manifest/memory.ts` `readRelevantMemory`, called by `entrypoints/modify_intent.ts` |

## One row per call type (`RoutingCall` in `llm/router.ts`)

| Call type | Function | What enters the prompt | Cap on each | No cap |
| --- | --- | --- | --- | --- |
| `intent_refinement` | `refineIntent` (`llm/classify.ts`) | the instruction; component files; project notes; up to 8 memory lines (each scanned) | files 12,000 then 6,000; notes 500; memory 8 lines by the reader | instruction; the length of each memory line |
| `change_classification` | `classifyModification` | the instruction; component files; project notes; neighbour files (from the caller); on the one re-ask, the compile failure reason | files 12,000 then 6,000; notes 500; neighbours 6,000 by `gatherNeighborContext` | instruction; neighbour files inside the function; the re-ask reason |
| `repair` | `classifyRepair` | failing files; the shaped failure text; the ledger; the operation name | files 12,000 then windows; failure 4,400 characters by `shapeFailure`; ledger 8 x 160 | failure text inside `classifyRepair` itself (a caller that does not shape it sends it all) |
| `escalation` | `escalateJudgeAndRepair` (`llm/escalate.ts`) | the instruction; failing files; neighbour files; the failure reason; the ledger | files as repair; neighbours 6,000 by `gatherNeighborContext`; ledger 8 x 160 | instruction; neighbour files inside the function; the failure reason |
| `greenfield_plan` | `classifyGreenfield` | the intent; project notes; recorded conventions; known components; a dependency notice | notes 500 | intent; conventions; known components |
| `mention_extraction` | `extractMentionCandidates` | the intent only | none | intent |
| `diff_classification` | `classifyDiff` | every touched file, before and after (a new file in full) | none | the whole diff |

## Things this read found

- Three call types send an input with no cap anywhere: `mention_extraction` (intent), `diff_classification` (the whole diff) and `greenfield_plan` (intent, conventions, known components). Nothing here shows they cause failures; this is a list, not a finding of harm. A large diff goes to the model whole.
- Neighbour files are capped by the caller, not by `classifyModification` or `escalateJudgeAndRepair`. A new caller that skips `gatherNeighborContext` sends them uncapped. The test proves the functions do not cap them.
- The 12,000 threshold means a component just under it goes in whole, so the largest unreduced block is 12,000 and the reduced block is 6,000: the prompt can fall by half when a component grows by one line.
- Estimates use a fixed 3.5 characters per token and are not calibrated against provider-reported usage (`context/config.ts` and `tokens.ts` say so). The cap numbers are starting points, not measured optima.
- The instruction has no length cap at any call. Whether the CLI caps it before it reaches these functions was not read in this package.
