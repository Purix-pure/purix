# Handoff: Phase 4 (MCP contract), session of 2026-12-05

Base: `packages.zip` + `purix-merged-overlay-on-packages-2026-12-05.zip`. This delta unzips over that tree. Not merged: WP-0.2 and WP-0.1 code (never uploaded); expect conflicts in `classify.ts` / `call_log.ts` / `providers.ts` with WP-1.3.

Status: WP-4.0 done elsewhere. WP-4.2, 4.4 done. WP-4.1 built on the plan's proposal, provisional until PD-10. WP-4.3 test only (descriptions unchanged, not tried with a real agent). WP-4.5 design written, awaiting Mian. WP-4.6 measured (worst 2.37 s; nothing more needed). WP-4.8 tests done; policy text awaiting approval. WP-4.7 not started (needs PD-9, G2). Gate G4 not met.

Checked: mcp-server suite 218/218; typecheck of mcp-server, core, cli; guard scripts (boundary, cycles, exports, single-point, tool-boundary, artifact, env-docs, version, claims). `smoke-test.mjs` passed 6/6 before the output schemas were trimmed and was not re-run. Not run: CLI and core test suites, `pnpm -r test`, any real agent.

Fingerprint: `42e8133ea91b1e4c` (baseline `a01e5b2d9a060f84`). Pinned in `docs/mcp-fingerprint.txt`.

Open decisions for Mian: PD-10 (output-schema tool list; `refused` default for unrecorded outcomes; `purix_adopt` not included), policy text in `docs/MCP_SURFACE.md`, `docs/MCP_APPROVAL_DESIGN-2026-12-05.md`, the WP-4.2 limits chosen by the session, PD-8, PD-1.

Next session: merge WP-0.2/0.1 code if supplied, re-run the full suites and smoke test, write per-package reports, then finish G4 once decisions arrive.
