# Releasing Purix

This is the one description of how a change gets to GitHub and how a version gets to npm. If a script or workflow disagrees with it, fix one of them in the same pull request.

## The rule

A problem is found at the earliest step that can find it, and nothing is published that has not passed, as the same commit and the same files, everything a normal change has to pass.

| Step | What runs | What it is for |
| --- | --- | --- |
| Before push | `.githooks/pre-push`: the quick gates and the build (a few minutes) | stale versions, types, lint, stale document quotes and claims |
| Pull request | `ci.yml`: all gates and tests on Linux (Node 22.13.0, 24, latest) and Windows; macOS reports but does not block | bugs that show up on one system or one Node version |
| Publish, preflight | the version matches, and is not on npm yet | fails in seconds, not after an hour |
| Publish, CI | the whole of `ci.yml` again, on the released commit | the release is held to the same list as every commit |
| Publish, build | pack once; `release-check.mjs package` on those files: clean install, first use, **a change sent over MCP**, contents, exact internal versions, SBOM, audit | what users receive, not the source tree |
| Publish, publish | the checked files are uploaded with provenance, by a job that installs no dependencies | what was checked is what ships |
| After publish | `check-registry.mjs post`: versions, tag, provenance, install from npm | the registry really has it |
| Weekly | `repeat-run.yml`: the suite many times on Linux and Windows | flaky tests and races |

## One-time setup (GitHub and npm web pages)

Nothing in the repository can turn these on.

1. In each clone: `pnpm run hooks:install`.
2. GitHub, Settings, Rules, Rulesets, **New branch ruleset**: target the default branch; enable *Require a pull request before merging* (0 approvals if you work alone), *Require status checks to pass*, and *Block force pushes*. Required checks: `validate (node 22.13.0)`, `validate (node 24)`, `validate (node latest)`, `conformance`, `os-smoke (windows-2022)`, `os-smoke (windows-latest)`. A check appears in the list only after it has run once.
3. **New tag ruleset** for `v*`: restrict creations, updates and deletions; add yourself (repository admin) to the bypass list. A `v*` tag starts a publish.
4. npm, each of the three packages, Settings: trusted publisher = this repository and `publish.yml`; publishing access = require two-factor authentication and disallow tokens.

## Every change

1. Make a branch. Do not commit to `main`.
2. `git push`. The hook runs first, on the files in your folder, so commit everything before pushing. `git push --no-verify` skips it; CI still runs.
3. Open a pull request. Merge when the required checks are green.
4. A red check is a finding. Read the stage log (`test-logs-*` artifact). Re-run only when the log shows the runner failed (for example, no runner was assigned). A test that fails once and passes on re-run is flaky: write it down and fix it; do not just re-run it.
5. A bug that got past this process gets a test or a check that fails without the fix, at the earliest step that could have caught it.

## A release

```powershell
.\scripts\release.ps1 -Version X.Y.Z-beta.N              # branch, version everywhere, test:all, push
# open the pull request, wait for green, merge, then:
git checkout main
.\scripts\release.ps1 -Version X.Y.Z-beta.N -Publish     # tag; starts "Publish to npm"
# wait for the workflow to be green, then:
.\scripts\release.ps1 -Version X.Y.Z-beta.N -SetLatest   # move `latest`, install, check
```

Before `-Publish`, check by hand what no script here can (write the result in the pull request):

- [ ] A real coding agent uses the hooks and MCP tools on this build: at least one of OpenCode or Codex, a blocked direct edit and a committed change (`scripts/real-agent-kit.mjs`; results in `docs/client-runs.json`).
- [ ] The approval screen, used by a person, if approval code changed.
- [ ] The changelog says what changed for a user.

A step not done is written as "not done", never left out.

## When something goes wrong

- **The workflow failed before the publish job.** Nothing is on npm. Fix through a pull request. Delete the tag (`git push origin :refs/tags/vX`, `git tag -d vX`) and run `-Publish` again.
- **It failed during the publish job** (some packages are up, some are not). A version cannot be reused: bump and release again.
- **It failed only in the check after publishing.** Do not re-run the publish. Run `node scripts/check-registry.mjs post --version X --tag beta --install` a little later.
- **A published version is bad.** Move `latest` and `beta` back with `npm dist-tag add`, `npm deprecate` the bad version with a message, and release a fix. npm limits unpublishing.

## Not done yet, on purpose

- **macOS does not block** and Apple silicon is not tested: GitHub has often not assigned those runners.
- **npm staged publishing** (CI uploads, a person approves with 2FA before it is public) would add a human stop at the last step. It needs npm 11.15.0 or later, one approval per package, and changes to the check after publishing.

## Sources for the practice

- Google, *Site Reliability Engineering*, Release Engineering: https://sre.google/sre-book/release-engineering/
- Google Testing Blog, Flaky Tests at Google: https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html
- Evil Martians, the secure way to release an npm package: https://evilmartians.com/chronicles/the-secure-way-to-release-an-npm-package
- GitHub, ruleset rules: https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets
- npm, staged publishing: https://docs.npmjs.com/staged-publishing

## MCP registry

After a release: publish the **root** `server.json` (it starts `npx @purix/cli mcp-serve`) with `mcp-publisher login github`, then `mcp-publisher publish`. Do not publish `packages/mcp-server/server.json`; that package has no executable.
