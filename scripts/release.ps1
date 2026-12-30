# scripts/release.ps1: the maintainer's three release steps. The whole process is in docs/RELEASING.md.
#
#   .\scripts\release.ps1 -Version 0.4.0-beta.8              1. set the version on a branch release/<version>, test, push it
#        (open the pull request, wait for green checks, merge)
#   .\scripts\release.ps1 -Version 0.4.0-beta.8 -Publish     2. tag the merged main, which starts the "Publish to npm" workflow
#        (wait for that workflow to be green)
#   .\scripts\release.ps1 -Version 0.4.0-beta.8 -SetLatest   3. move npm's `latest` tag to it (needs `npm login`) and install it
#
#   -SkipTests (step 1 only) skips the local test:all. The pull request and the publish workflow still run CI.
# It stops at the first problem. `gh` is not needed.
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [switch]$Publish,
  [switch]$SetLatest,
  [switch]$SkipTests
)
$ErrorActionPreference = "Continue"
Set-Location (Split-Path -Parent $PSScriptRoot)
$repoUrl = "https://github.com/Purix-pure/purix"

function Run($label, [scriptblock]$cmd) {
  Write-Host "`n== $label" -ForegroundColor Cyan
  & $cmd
  if ($LASTEXITCODE -ne 0) { throw "$label failed (exit $LASTEXITCODE)" }
}
function Test-OnNpm($package) { [bool](npm view "$package@$Version" version 2>$null) }
function Assert-CleanUpToDateMain {
  $branch = (git rev-parse --abbrev-ref HEAD).Trim()
  if ($branch -ne "main") { throw "You are on '$branch'. Switch to main first: git checkout main" }
  if (git status --porcelain) { throw "There are uncommitted or untracked files. Commit or remove them first (git status)." }
  Run "pull latest main" { git pull --ff-only }
  if ((git rev-parse HEAD) -ne (git rev-parse "@{u}")) { throw "Local main has commits that are not on GitHub. Send them through a pull request first." }
}

if ($Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$') { throw "Version must look like 0.4.0-beta.8, got '$Version'" }
if ($Publish -and $SetLatest) { throw "Run -Publish first, wait for the workflow to be green, then run -SetLatest." }
$tag = "v$Version"

if ($SetLatest) {
  foreach ($p in "core", "mcp-server", "cli") {
    if (-not (Test-OnNpm "@purix/$p")) { throw "@purix/$p@$Version is not on npm (yet). Check the publish workflow." }
  }
  foreach ($p in "core", "mcp-server", "cli") { Run "latest -> $Version for @purix/$p" { npm dist-tag add "@purix/$p@$Version" latest } }
  Run "install @purix/cli@$Version globally" { npm install -g "@purix/cli@$Version" }
  $installed = (purix --version).Trim()
  if ($installed -ne $Version) { throw "purix --version says '$installed', expected '$Version'. If the dev link is active run: npm unlink -g @purix/cli, then install again." }
  Write-Host "`nDone. 'latest' is $Version and purix $installed is installed." -ForegroundColor Green
  return
}

Assert-CleanUpToDateMain
if (git tag --list $tag) { throw "Tag $tag already exists." }
if (Test-OnNpm "@purix/cli") { throw "@purix/cli@$Version is already on npm. npm never reuses a version: pick a higher one." }

if ($Publish) {
  $current = (Get-Content packages/cli/package.json -Raw | ConvertFrom-Json).version
  if ($current -ne $Version) { throw "main says version $current, not $Version. Merge the release pull request first." }
  Run "version check" { pnpm run version-check }
  Run "create tag $tag" { git tag $tag }
  Run "push tag $tag" { git push origin $tag }
  Write-Host "`nPublishing started. Watch it here (it runs all of CI first): $repoUrl/actions/workflows/publish.yml" -ForegroundColor Green
  Write-Host "When it is green: .\scripts\release.ps1 -Version $Version -SetLatest"
  return
}

$releaseBranch = "release/$Version"
Run "create branch $releaseBranch" { git checkout -b $releaseBranch }
Run "set version $Version everywhere" { pnpm run version-set $Version }
Run "install (refresh the lockfile check)" { pnpm install --frozen-lockfile }
Run "version check" { pnpm run version-check }
if (-not $SkipTests) { Run "full test run (test:all)" { pnpm run test:all } } else { Write-Host "`n(tests skipped)" -ForegroundColor Yellow }

Write-Host "`n== files that will be committed" -ForegroundColor Cyan
git status --short
$answer = Read-Host "`nCommit ALL of these and push $releaseBranch? (y/N)"
if ($answer -ne "y") { throw "Stopped before committing. Nothing was pushed. You are on $releaseBranch." }
Run "git add" { git add -A }
Run "git commit" { git commit -m "Release $Version" }
Run "push $releaseBranch" { git push -u origin $releaseBranch }
Write-Host "`nOpen the pull request: $repoUrl/pull/new/$releaseBranch" -ForegroundColor Green
Write-Host "After it is green and merged:  git checkout main; .\scripts\release.ps1 -Version $Version -Publish"
