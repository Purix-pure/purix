# Measurements and confirmations, 2026-11-27

What was actually run for the master plan's Stage 0 and for S1.3. Everything below ran on one Linux cloud VM (Intel Xeon 2.1 GHz, ext4, Node 22) with no real model. **Nothing ran on Windows or macOS.** A number here says nothing about those.

## S0.2: cost of the verification copy (`scripts/bench-verification-copy.ts`)

Real `populateVerificationCopy`, synthetic project (about 3 KB per file, 40 files per folder), median of 5 timed runs after a warm-up. Copy only: compile, test selection, tests and gates are not included.

| Files | Median | Min | Max |
| --- | --- | --- | --- |
| 1,000 | 231 ms | 166 ms | 275 ms |
| 5,000 | 1,969 ms | 1,369 ms | 2,085 ms |
| 20,000 | 7,452 ms | 7,199 ms | 7,560 ms |

What this does and does not show:

- Copy cost is real and about linear in file count here (roughly 0.2 to 0.4 ms per file). At 20,000 files it is several seconds per verification, and a repair loop pays it again. P2's cost claim is supported for the copy.
- It is **not** known to be "the largest known fixed cost" (plan S3.3). Compile and tests were not timed. S0.2 still needs those columns.
- The per-file filter (credential-file check) is not the cause: plain `cpSync` with no filter cost about the same in the same process (5.7 to 6.7 s at 20,000 files), and a trivial filter changed little.
- This VM's disk speed varies a lot between runs. An earlier throw-away run of a plain filtered copy took 1.3 s at 20,000 files on the same machine. Treat every figure as a rough size, and re-run on the target machine.
- Hardlinking the tree was 8 to 15 times faster in a throw-away test, but it is **unsafe for this use**: verification writes candidate files into the copy, and a write through a hardlink changes the real project file. Rejected. Copy-on-write (`COPYFILE_FICLONE`) is safe but needs a filesystem that supports it (Btrfs, XFS, APFS; not ext4 or NTFS), so it would be a platform-dependent fast path.
- **Decision D5 stays open.** Needed first: the same benchmark on the founder's Windows machine, where antivirus scanning and NTFS may make the copy far slower than here.

## S0.4: F1 to F4 (previous findings that the code suggests are fixed)

| # | Result | How |
| --- | --- | --- |
| F1 | Partly confirmed, **one part still open** | Run live through `spawnSync` in `platform/spawn_sync.ts`: a hanging child stopped at its 1.5 s deadline; an output flood stopped at the output cap after 47 ms. But a grandchild process outlives a timeout: `sh -c "sleep 47 & wait"` was stopped at 1 s and the `sleep 47` kept running. Under bubblewrap this is covered (`--unshare-pid --die-with-parent`, `sandbox/sandbox_exec.ts`); where bubblewrap is not used (Windows, macOS, Linux without it) test-runner worker processes can outlive a timeout. The code documents this limit. A fix needs an async tree-kill, which touches every verification call, so it is left for S3.4. |
| F2 | Confirmed by an existing real-process test | `state/repo_lock_blocked_holder.test.ts` (passes). Not re-run as a separate 30 s hold by hand. |
| F3 | Code read; wording tested, **the cap itself is not** | `test_discovery.ts` sets `truncated` at `MAX_FILES`. The "search was cut" wording is tested in `verify/outcome_and_cut_coverage.test.ts`. I found no test that actually builds a tree past the cap, so "stops at 20,000 and says so" is read, not run. Open for S3.4. |
| F4 | Existing test passes | `verify/impact_copy.test.ts`, run on Linux. Not run under bubblewrap by hand. |

## S2.3: a run that executed zero tests is "not tested"

Already built (the "count rule", A6-1): `verify/test_counts.ts` and `verify/tests.ts` return `no_tests` with `notRun: "no_tests_ran" | "all_skipped"`, and pytest's summary line is parsed because pytest exits 0 when everything is skipped. Covered by `test_counts.test.ts`, `tests_run.test.ts`, `python_run_tests.test.ts`. Not re-measured against real runners here, so the October row "three of four runners returned pass" is not confirmed closed by a run.

## S1.3: create is checked before it writes

See the changelog entry of the same date. Evidence that the old behavior was a real hole: the new end-to-end test `mcp-server/src/create_verification.test.ts`, run against the **original** `server.ts`, failed all three cases, and for the SQL-injection plan the old server answered `"widget" created (v1). Not tested: the starter files compile, but no test has run on them (status: pending).` after writing the file.

## Plan corrections found while doing this

- **S1.1 / S1.2 as written do not fit the MCP path.** The plan says approval "comes in through an interface". The CLI asks a person synchronously. The MCP server instead returns a pending request and re-runs the call after a person approves it (`requireGatedApproval`, `peekApprovedPayload`): two calls, with state in between. A callback cannot express that. The interface must be able to answer "approved", "denied" or "pending, request id N", and the engine must be re-entrant. That is a larger design than "a pure move". Create's duplication was smaller than the plan assumed, because both doors already shared `planNewComponent`, `writeScaffold` and the verifier; S1.3 was done by adding one shared function instead of the full extraction.
- **S3.3's premise ("the copy is the largest known fixed cost") is not supported by what was measured.** See S0.2 above.
