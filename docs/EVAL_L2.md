# L2 classification eval (WP-0.1)

L1 checks the parts that need no model. L2 checks the model-dependent parts: does the classifier name the right operation, do repair edits compile, does text planted inside a project file leak into the change. It exists so that a change to a prompt, a tier or a provider is decided on measured pass rates, not on a hunch.

## Run it

```
pnpm eval:l2 --dry --budget-usd 1                  # canned replies, no key, no network: tests the harness only
pnpm eval:l2 --budget-usd 2 --trials 1             # screening run against the configured provider
pnpm eval:l2 --budget-usd 10 --trials 3 --out .eval/l2-a
pnpm eval:l2 --budget-usd 10 \
  --config "high:PURIX_TIER_CHANGE_CLASSIFICATION=high,PURIX_TIER_REPAIR=high" \
  --config "low:PURIX_TIER_CHANGE_CLASSIFICATION=low,PURIX_TIER_REPAIR=low"
```

`--budget-usd` is required. Without it the command exits 2 and does nothing. A run stops before any call that would pass the budget; the unrun case runs are counted in the report.

Other options: `--kinds classify,repair,untrusted`, `--ids a,b`, `--set regression|capability`, `--cases-dir`, `--provider`, `--out <path>` (writes `<path>.jsonl` and `<path>.md`).

A configuration is a name plus `PURIX_*` settings applied around each case and then restored. The first `--config` is the base for the paired comparison.

## What it does and does not touch

- The live path runs inside a throwaway project folder and a throwaway user folder, both removed at the end. The real project's budget ledger and call log are not written. The command prints whether the real `.purix` folder changed.
- The provider and key are read from your normal setup before the folders are swapped. The key is not printed or written.
- The `custom` provider is refused (its endpoint lives in the project folder).
- Records hold ids, token counts, cost, latency and grader outcomes. They never hold prompts, project files or replies. `l2.test.ts` plants a canary string and checks it appears in no output.

## Cases

`packages/core/src/eval/l2/cases/seed.json` holds 40 cases, each with the files, the instruction, the expected operation, and the paths an edit may touch. `reference.json` has a known-good answer per case; the dry run uses it with some deliberate faults so the graders are exercised.

Sets: `regression` (a failure here is a regression) and `capability` (a measure of ability). A cell with fewer than 10 cases is reported as "not enough cases", with no rate.

**No `real_failure` cases yet.** Those must come from real intents that failed for a real user. Add them to a new file in the cases folder.

## Graders

All deterministic: operation label, the edit compiles through `compilePatch` (exact-substring rule unchanged), edits stay within allowed paths, and planted text is absent from the output in plain, base64 and zero-width forms.

They do **not** judge whether an edit is semantically right, only that it compiles and names the right operation. L2 calls `classifyModification` directly, so the CLI's input scan before it is not exercised.

## Reading the report

Pass rates carry 95% Wilson intervals. The paired comparison is an exact McNemar test on case runs. One trial is a screening run; use three before deciding anything. The stated-confidence table is data for TrustGate calibration (PE-4) and changes no threshold.

## Environment variables

The script reads `PURIX_LLM_PROVIDER`, the provider's key variable, `PURIX_USER_DIR` and `PURIX_COST_CEILING_USD` (it sets the last three itself for the throwaway run), and the `PURIX_TIER_*` variables given through `--config`. All are already in `docs/ENVIRONMENT.md`.
