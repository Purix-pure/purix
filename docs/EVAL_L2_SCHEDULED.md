# Scheduled live L2 evaluation (WP-5.5)

This is how the weekly live run of the L2 classification eval is set up, what it needs from you, and how to read what it says. The replay half of the eval (WP-0.1) runs on pull requests. This half calls a real model, so it runs only on a schedule or when you start it.

Files: `.github/workflows/eval-l2-live.yml`, `scripts/eval-l2-compare.mjs`, `scripts/eval-l2-compare-power.mjs`, tests `scripts/eval-l2-compare.test.mjs` and `scripts/eval-l2-live-workflow.test.mjs`.

## Status of this work

| Part | State |
|---|---|
| Workflow file | Written. It has not run on GitHub. Its shell steps were run locally under bash with a stub `pnpm` (23 tests). |
| Compare script | Written and tested locally (20 tests). |
| One real run by you, result recorded | Not done. WP-5.5 is only done when this exists. |
| Baseline file `eval/l2-baseline.jsonl` | Does not exist. It comes from the WP-0.4 decision run. |
| Regression set | Empty today. Every case in `seed.json` is `capability` (40 of 40). Until WP-0.4 moves cases to `regression`, the compare step has nothing to compare and exits 2. |

## What you set up once

Under Settings, Secrets and variables, Actions:

| Name | Kind | What it is | Default |
|---|---|---|---|
| `PURIX_L2_COST_CEILING_USD` | Variable | Most one run may spend, in dollars. This is the PD-3 figure. | None. The run stops before anything else when it is missing, empty, zero or not a plain number. |
| `PURIX_L2_PROVIDER` | Variable | Provider id from the registry, for example `anthropic`. This is the PD-4 choice. | None. |
| `PURIX_L2_KEY_ENV_VAR` | Variable | Name of that provider's key variable, for example `ANTHROPIC_API_KEY`. The registry names are in `packages/core/src/llm/providers.ts`. | None. |
| `PURIX_L2_API_KEY` | Secret | The key. | None. |
| `PURIX_L2_CONFIG` | Variable, optional | One eval configuration, for example `haiku:PURIX_ANTHROPIC_MODEL_LOW=<model>,PURIX_TIER_CHANGE_CLASSIFICATION=low,PURIX_TIER_REPAIR=low`. Without it the run uses the provider's default models under the configuration name `default`. | Unset. It is not a cost control. |

The compare step pairs results by configuration name, so the name in this variable must be the name used in the baseline file. A baseline made with `--config haiku:...` does not pair with a scheduled run that has no `PURIX_L2_CONFIG`; the compare then reports not enough data, not a pass.

How the key is handled: the secret is read in one step only, the live run step. It is put into the environment under the provider's variable name, the helper variable is removed, and `pnpm eval:l2` is started. It is never put in an argument, a file or a log line (the workflow test checks the step's text and runs it with a stub). Another place the secret is named is a presence check that tests only whether it is non-empty.

What the eval itself does with the key: `scripts/eval-l2.ts` resolves it, runs inside a throwaway project and user folder, and sets its own cost ceiling to the same budget. That is the second guard under the workflow's ceiling.

## Starting a run

Actions tab, "Live L2 eval (scheduled)", Run workflow. Inputs:

| Input | Default | Use |
|---|---|---|
| `trials` | 3 | 1 to 10. Three is the number to decide on. |
| `dry_run` | false | true makes no model call and needs no key or provider. It runs the harness with canned replies and the compare script's tests. It still needs the ceiling variable. |
| `allow_no_baseline` | false | true only for the first real run, before the baseline file exists. Scheduled runs never allow it. |

The schedule is Monday 04:00 UTC (`0 4 * * 1`). Weekly is the starting suggestion in the plan, and nothing in the research argues for another figure, so it is a setting you can change.

About `--live`: the plan text says `pnpm eval:l2 --live`. `scripts/eval-l2.ts` has no such flag. A live run is a run without `--dry`, so the workflow does not pass `--live`, and the test checks that every flag it passes exists in the script.

## What the run does, in order

1. Checks the settings. Fails here, before checkout and before any call, if one is missing or malformed.
2. Installs dependencies.
3. Live run, or the dry run when `dry_run` is true.
4. Fails if the report contains `STOPPED EARLY`. `eval-l2.ts` exits 0 when it stops at the ceiling, so without this step a truncated run would be compared as if complete.
5. Compares the regression set with `eval/l2-baseline.jsonl`. The compare output is also written to the job summary.
6. Uploads `.eval/l2-live.jsonl` and `.eval/l2-live.md` as the artifact `eval-l2-live-result`, kept 90 days, even when an earlier step failed.

No reply text is recorded. The workflow never passes `--keep-replies`; that flag does not exist in `eval-l2.ts`, and the workflow test fails if the text appears in the file. Result rows hold the case id, set, pass or fail, the checks, token counts and cost, and no model output.

## The compare rule and why it has two tests

```
node scripts/eval-l2-compare.mjs --baseline <old.jsonl> --candidate <new.jsonl> [--min-drop 10] [--alpha 0.05] [--min-runs 10] [--json]
```

It looks only at rows in the `regression` set, one configuration at a time. A configuration regresses when both hold:

1. the pass rate fell by at least 10 percentage points, and
2. a one-sided Fisher exact test of "the candidate pass rate is lower" gives p below 0.05.

Why not one test alone. A size limit alone fires on noise when runs are few: 10 of 10 against 8 of 10 is a 20 point drop and has p of about 0.24, which is a result you would see by chance often. A significance test alone fires on a trivial drop when runs are many: 1000 of 1000 against 970 of 1000 is significant and still only 3 points. The size limit says how much matters. The test says whether the data can tell it from chance. Both thresholds are settings, and the figures below are what they do at the sizes this eval has.

Where the numbers come from. The 0.05 level is the usual convention for one test. The 10 point size is a judgment, not a measured quantity: nothing in the research or the repository measures run-to-run variation of a live model on these cases, because no live run has been made. Treat both as starting values and revisit after the first few weekly runs show how much the regression set moves with nothing changed. The tables below are computed, not estimated: `node scripts/eval-l2-compare-power.mjs` prints them (exact binomial sums over the rule above).

Runs per side are cases times trials. The rows assume a baseline that passed every run.

| Runs per side | Smallest candidate pass rate that fires | Drop that fires |
|---|---|---|
| 10 | 60.0% (6 of 10) | 40.0 points |
| 20 | 75.0% (15 of 20) | 25.0 points |
| 30 | 83.3% (25 of 30) | 16.7 points |
| 60 | 88.3% (53 of 60) | 11.7 points |
| 90 | 88.9% (80 of 90) | 11.1 points |
| 150 | 89.3% (134 of 150) | 10.7 points |

False alarm chance when nothing changed and both sides truly pass at the rate shown:

| Runs per side | True pass rate 95% | 90% | 80% |
|---|---|---|---|
| 30 | 0.36% | 1.30% | 2.30% |
| 90 | 0.12% | 1.18% | 3.39% |

Chance of catching a real drop (true rates, not observed ones):

| Runs per side | 95% to 80% | 95% to 70% | 90% to 70% | 95% to 50% |
|---|---|---|---|---|
| 30 | 36.4% | 74.5% | 48.9% | 99.2% |
| 90 | 84.0% | 99.7% | 94.7% | 100.0% |

Reading this: with 30 runs per side (for example 10 regression cases at 3 trials) a 15 point real drop is missed about two times in three, and false alarms are rare. With 90 runs per side the rule sees a 15 point drop most of the time. The honest reading is that a small regression set cannot guard against small drops; grow the regression set, or raise trials, if you need to catch them. The script does not decide this for you.

These are properties of the rule on independent runs. Runs of the same case across trials are not fully independent (the same case tends to pass or fail together), so the real false alarm and miss figures can be worse than the table. That is a stated limit of using Fisher's test here, not something measured.

## Exit codes

| Code | Meaning | Workflow result |
|---|---|---|
| 0 | No regression found | Step passes |
| 1 | Regression in at least one configuration; the per-case changes are listed | Step fails |
| 2 | Fewer than `--min-runs` regression-set runs on one side (or none at all); no claim either way | Step fails |
| 3 | Bad input: missing file, line that is not a result record, bad flag | Step fails |

A configuration present on one side only counts as not enough data for that configuration. The per-case list is for a person reading the failure. It never changes the verdict.

## The baseline

The baseline is the `.jsonl` written by the WP-0.4 decision run (three trials), copied to `eval/l2-baseline.jsonl` and committed. Rows hold no reply text, so the file is safe to commit. Steps are in `docs/internal/history/WP-0.4-RUN-SHEET-2026-12-09.md`.

The result rows do not say which model produced them. When you commit the baseline, put the provider, the model tier setting and the date in the commit message, and make a new baseline whenever PD-4 changes the models. A candidate run against a baseline from a different model is a model comparison, not a regression check.

The first real run: start with `allow_no_baseline` true if no baseline exists yet. The step warns that nothing was compared. Record the result, then commit the baseline from the WP-0.4 run.

## A stubbed local run (no model, no key)

Dry run of the eval, 40 cases and 3 trials, then the compare on its output (replies are canned by the harness, so these numbers say nothing about any model):

```
eval-l2: 40 cases x 1 configuration(s) x 3 trial(s), budget $1 (dry run)
eval-l2-compare: neither file has a regression-set run; nothing to compare
exit=2
```

Exit 2 is correct here: every seed case is in the capability set. The same compare on a fixture where 60 classify rows are marked `regression`, a baseline passing 60 of 60 and a candidate passing 40 of 60:

```
eval-l2-compare: REGRESSION: the regression set got worse
config default: regression
  baseline  60/60 (100.0%)
  candidate 40/60 (66.7%)
  pass rate fell 33.3 points (limit 10) and one-sided Fisher p=0.0000 is below 0.05
exit=1
```

The fixture rows were made from the dry run's rows by changing `set` and `passed`; they are test data, not results.

## What has not been tested

- The workflow has not run on GitHub. Expression handling (`vars.`, `secrets.`, `github.event.inputs`) was read, not executed; only the shell steps were run, locally on Linux, with a stub `pnpm`.
- No YAML parser is a dependency of the repository, so the workflow test reads the file as text. A YAML syntax error that the text checks miss would show on the first push. PyYAML parsed the file without error in this session (`python3 -I -c "import yaml; yaml.safe_load(open('.github/workflows/eval-l2-live.yml'))"`); that is a syntax check, not a GitHub check.
- The cost ceiling in the workflow is the eval's own budget figure. Whether the provider bills more than the eval's estimate is not covered here.
