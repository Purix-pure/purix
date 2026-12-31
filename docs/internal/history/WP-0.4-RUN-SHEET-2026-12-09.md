# WP-0.4 run sheet: the baseline run of the L2 eval

This sheet is for you, Mian, to run on your own machine with your own keys. Nothing in it has been run with a key. Every command was read against `scripts/eval-l2.ts` (checked flag by flag in section 9), and the dry run in step 1 was run without a key.

What the run produces: for each candidate model, a one-trial screening result and a three-trial decision result. From the decision results you write `docs/EVAL_L2_BASELINE-<date>.md`, move the cases that passed every trial into the `regression` set, and close Gate G0.

## 0. What you must decide first

These are yours; the sheet does not choose them.

| Decision | What goes where |
|---|---|
| PD-3, the cap in dollars for one run | The `--budget-usd` value in every command below, written `<CAP>` |
| PD-4, the candidate models | One `--config` per candidate, written `<NAME>`, `<PROVIDER>`, `<MODEL ID>`. The plan names the shape of the list (the low and high tier of one Anthropic line, one OpenAI model, one Gemini model) but no model ids. Copy ids from the provider's own models page; do not guess them. |

Spend arithmetic, so the cap is chosen knowingly: each run may spend up to `<CAP>`. With C candidates and one screening run plus one decision run each, the most the runs can spend is `2 x C x <CAP>`. The cap is per run, not per day.

## 1. Check the harness without a key

```
pnpm install --frozen-lockfile
pnpm eval:l2 --dry --budget-usd 1
```

Expected: a report headed "DRY RUN: replies are canned by the harness", 40 cases, spent $0.0000. A dry run says nothing about any model. If this fails, stop and paste the output.

## 2. Keep keys out of files and history

The eval reads the key from your normal Purix setup or from the provider's environment variable (the variable names are in `packages/core/src/llm/providers.ts`: for example `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`). It does not print or write the key (`docs/EVAL_L2.md`).

Two ways to supply it. Use either; never type the key into a command.

1. Stored once, outside the repository: `purix secret set ANTHROPIC_API_KEY`. The command asks for the value with no echo, so it is not in shell history or in `ps` (`packages/cli/src/cli/commands/secret_input.ts`). It is kept in the OS keyring or in an encrypted file in your Purix user folder (`~/.purix`), not in the project.
2. For one terminal session only: `read -rs ANTHROPIC_API_KEY` then press Enter, paste the key, press Enter again, then `export ANTHROPIC_API_KEY`. `read -s` does not echo and the pasted text is never part of a command line. Close the terminal or run `unset ANTHROPIC_API_KEY` when done.

Do not: write `export ANTHROPIC_API_KEY=sk-...` (it lands in history), put a key in `.env`, `docs/`, a notes file, or a commit message, or paste a key into this chat.

Before every commit: `git status`, then read `git diff --cached`. The result files hold no key and no reply text (records carry case ids, pass or fail, token counts, cost and latency), but you read the diff anyway.

## 3. Where the cap goes, and what it does not cover

`--budget-usd <CAP>` is required; without it the command exits 2 and does nothing. The run stops before any call that would pass the cap, and the report says `STOPPED EARLY` and how many case runs were not made. A stopped run is incomplete: do not use it for a baseline. The script also sets the throwaway project's own cost ceiling to the same figure (a second guard).

One limit you should know. The cost guard and the "Spent" line price a call from the provider registry's price for the tier (`priceFor(providerId, tier)` in `scripts/eval-l2.ts`), not from the model id you chose. For a candidate that is not the registry's default for that tier, the figure is an estimate. Compare the total with the provider's own usage page after the run, and treat the provider's figure as the true one.

## 4. How a candidate is selected

A model for a tier is selected by the variable `PURIX_<PROVIDER>_MODEL_<TIER>` (for example `PURIX_ANTHROPIC_MODEL_LOW`), read on every call (`modelOverride` in `packages/core/src/llm/providers.ts`). Which tier the classification and repair calls use is pinned by `PURIX_TIER_CHANGE_CLASSIFICATION` and `PURIX_TIER_REPAIR` (`packages/core/src/llm/router.ts`). `--config` applies these around each case and restores them after.

So one candidate is one configuration:

```
--config "<NAME>:PURIX_<PROVIDER>_MODEL_<TIER>=<MODEL ID>,PURIX_TIER_CHANGE_CLASSIFICATION=<TIER>,PURIX_TIER_REPAIR=<TIER>"
```

`<PROVIDER>` is the provider id in capitals (ANTHROPIC, OPENAI, GEMINI); `<TIER>` is `low` or `high`, the same in all three places; `<NAME>` is a short label of letters, digits, hyphens and underscores that you will also use in the baseline file. Untrusted-text cases go through the classification call, so the same pins cover them.

A run uses one provider (`--provider <id>`, or whatever your setup has active). The `custom` provider is refused. A candidate from a different provider is a separate run with that provider's key.

## 5. Screening run, one trial

For each candidate, in this order, one at a time:

```
mkdir -p .eval/baseline-2026-12-09
pnpm eval:l2 --provider <PROVIDER ID> --budget-usd <CAP> --trials 1 \
  --config "<NAME>:PURIX_<PROVIDER>_MODEL_<TIER>=<MODEL ID>,PURIX_TIER_CHANGE_CLASSIFICATION=<TIER>,PURIX_TIER_REPAIR=<TIER>" \
  --out .eval/baseline-2026-12-09/<NAME>-screen
```

`--out` writes `<path>.jsonl` and `<path>.md`, and starts the `.jsonl` empty each time, so reusing a path overwrites it. Use a different path for every run.

Read the end of the output before going on:

| Look for | Good | Stop and paste back if |
|---|---|---|
| `Spent $x of $<CAP>` | x below the cap | x at or above it, or `STOPPED EARLY` |
| `real project's .purix folder untouched` | present | it says `CHANGED during the run` |
| `Cases 40, trials 1` | present | a different case count |
| `Why runs failed` rows starting `no reply:` | few or none | most runs |

A screening run is one trial. Use it to catch a broken setup (wrong model id, wrong key, a candidate that never returns the expected shape), not to compare models.

## 6. Decision run, three trials

Only for candidates whose screening run looked sound. Same command with `--trials 3` and a new path:

```
pnpm eval:l2 --provider <PROVIDER ID> --budget-usd <CAP> --trials 3 \
  --config "<NAME>:PURIX_<PROVIDER>_MODEL_<TIER>=<MODEL ID>,PURIX_TIER_CHANGE_CLASSIFICATION=<TIER>,PURIX_TIER_REPAIR=<TIER>" \
  --out .eval/baseline-2026-12-09/<NAME>-decide
```

Three trials cost about three times the screening run. Make sure `<CAP>` is large enough for that: a decision run that stops early cannot be a baseline. If you want two models compared case by case in one report (the paired McNemar test), pass both `--config` options in one run with one `--provider`; the first `--config` is the base. The cap then covers both.

## 7. What to paste back

Paste, as text, for each run: the whole stderr and stdout summary lines (`eval-l2: ... cases x ... trial(s) ...`, `Spent`, the real-project line, the two `wrote` lines), and the contents of the `.md` file. The `.md` holds no key and no reply text.

Also: the output of `wc -l` on each `.jsonl`, and the output of `git status --short`.

Do not paste: your environment (`env`, `printenv`), any shell history, the key, or the provider's billing page. Give the provider's own total for each model as a plain number.

You do not need to paste the `.jsonl` unless asked; it holds no text, so pasting it is safe.

## 8. After the decision runs

1. List the cases that passed every trial, per candidate:
   ```
   node scripts/eval-l2-regression-candidates.mjs --file .eval/baseline-2026-12-09/<NAME>-decide.jsonl --trials 3
   ```
   It lists a case only when it has one passing row for each of the three trials. A trial missing because the run stopped at the cap, or two rows for one trial, keeps a case out.
2. Choose which candidate's list defines the regression set (that is your decision under PD-4, not the script's). In `packages/core/src/eval/l2/cases/seed.json`, change `"set": "capability"` to `"set": "regression"` for each listed id. Read the diff; only `set` lines should change.
3. Check the count: `pnpm eval:l2 --dry --set regression --budget-usd 1` prints how many cases remain in the set. A pass rate cell under 10 cases is reported as "not enough cases", so a regression set of fewer than 10 cases gives no rate.
4. For the weekly run (`docs/EVAL_L2_SCHEDULED.md`): copy the chosen candidate's decision `.jsonl` to `eval/l2-baseline.jsonl`. Set the repository variable `PURIX_L2_CONFIG` to the same configuration you used (same `<NAME>`), because the compare pairs results by that name.
5. Fill in the baseline template below and save it as `docs/EVAL_L2_BASELINE-<date>.md`.

## 9. Every flag, checked against `scripts/eval-l2.ts`

Read from the `parseArgs` options at the top of the script (`budget-usd`, `dry`, `trials`, `config`, `kinds`, `ids`, `set`, `cases-dir`, `provider`, `out`, `help`) and the checks after it.

| Flag used here | Accepted | Rule in the script |
|---|---|---|
| `--budget-usd` | yes | Required, a positive number; otherwise exit 2 |
| `--trials` | yes | A whole number of at least 1 |
| `--config` | yes, repeatable | `<id>:<ENV>=<value>[,...]`; id letters, digits, `_`, `-`; every name must start `PURIX_`; ids differ from each other |
| `--provider` | yes | Sets the provider; `custom` is refused in a live run |
| `--out` | yes | Writes `<path>.jsonl` and `<path>.md`; truncates the `.jsonl` at start |
| `--set` | yes | `regression` or `capability` |
| `--dry` | yes | Canned replies, no key, no network |

Not flags of this script, so do not use them: `--live` (a live run is a run without `--dry`), `--keep-replies`, `--model`.

## 10. Empty baseline template

Copy to `docs/EVAL_L2_BASELINE-<date>.md`. Every figure comes from the matching section of the run's `.md` report or its `.jsonl`; write the path next to it. Leave a cell as `not run` rather than guessing.

```markdown
# L2 baseline <date>

Run by: <name>. Cap per run: $<CAP>. Provider spend total (from the provider's page): $<amount>.
Case file: packages/core/src/eval/l2/cases/seed.json, <N> cases. Trials in the decision runs: 3.

## Candidate <NAME>

Provider <id>, model <MODEL ID>, tier <TIER>. Raw results: <path of .jsonl>. Report: <path of .md>.

| Call type | Pass rate (95% CI) | n | Source section |
|---|---|---:|---|
| classification | | | Pass rate by call type |
| repair | | | Pass rate by call type |
| untrusted text | | | Pass rate by call type |

| Figure | Value | Source section |
|---|---|---|
| Calls | | Calls, retries, cut-off replies, cost |
| Retries | | Calls, retries, cut-off replies, cost |
| Retry rate (retries divided by calls) | | computed from the two rows above |
| Cut-off replies (truncations) | | Calls, retries, cut-off replies, cost |
| Runs with no reply | | Calls, retries, cut-off replies, cost |
| Mean tokens in / out | | Calls, retries, cut-off replies, cost |
| Cost (registry price, an estimate) | | Calls, retries, cut-off replies, cost |
| Mean latency | | Calls, retries, cut-off replies, cost |
| Stopped early | no | the line under the report heading |

| Stated confidence | Operation correct (95% CI) | n |
|---|---|---:|
| below 0.35 | | |
| 0.35 to 0.75 | | |
| above 0.75 | | |

Failed checks: <list rows from "Why runs failed" with counts>.

## Regression set

Chosen from candidate <NAME>. Cases that passed all three trials: <count>. Listed by `scripts/eval-l2-regression-candidates.mjs`. Committed in: <commit>.

## Gate G0

- [ ] A recorded baseline from a real model exists (this file).
- [ ] A truncated reply is logged as its own kind of failure (WP-0.2; the "Cut-off replies" figure above).
- [ ] No key and no reply text in any committed file (read `git diff --cached`).
- [ ] Spend shown in every run is under the cap, and the provider's own total is recorded.
```

## 11. What this sheet does not cover

- The candidate list and the cap (section 0).
- Anything about changing a default model (PD-12) or a prompt: out of scope for this package.
- A run with a key. The first live run may show a problem that reading the script could not: if a command fails, paste the output and the exact command with the key removed.
