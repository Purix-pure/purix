// src/gates/test_cheat_routes.ts
//
// Session B-cheats. An agent can make a test run pass without fixing the code in more ways than editing a test file:
//   test_settings  the runner's own settings (pytest.ini, jest.config.*, coverage thresholds ...) say which tests run and what counts
//   test_setup     conftest.py runs before every test in its folder and can skip, reorder or rewrite them
//   ci_settings    the CI files decide what the build runs and which checks must pass
//   snapshot       a saved snapshot is the "right answer" a test compares with; rewriting it to match the current output makes the test pass
// (The fifth route, new skip and expected-failure markers INSIDE a test file, is the test-integrity check's: verify/test_integrity.ts and
// verify/python_test_integrity.ts.)
//
// These are not a new gate. They are lists for the existing Deterministic Override Floor (gates/trustgate.ts): a hit turns an auto-commit
// into a human confirmation, the same outcome the conftest.py entry has always had, and never blocks. This file only holds
//   - the path lists, so the floor and the plain-language reason read the same lists and cannot drift,
//   - the one conditional rule (a snapshot edit is explained when a source file changed with it), and
//   - the short reason that names the file and the route.
//
// Over-matching is the safe direction here (a hit costs a look, not a stop). Pure path matching: no disk, no model.
import { matchAnyPath } from "./path_match.js";
import { isTestPath } from "../verify/test_discovery.js";
import { isPythonTestPath } from "../verify/python_test_discovery.js";

export type CheatRoute = "test_settings" | "test_setup" | "ci_settings" | "snapshot";

/** CI and release automation. Nested copies count: monorepos keep child pipelines and per-package CI files in sub-folders. */
export const CI_SETTINGS_PATTERNS: readonly string[] = [
  ".github/workflows/**",
  ".github/actions/**", // a composite action runs inside a workflow
  "**/.gitlab-ci.yml",
  "**/.gitlab-ci.yaml",
  "**/*.gitlab-ci.yml",
  "**/*.gitlab-ci.yaml",
  ".gitlab/**",
  "**/.circleci/**",
  "**/azure-pipelines.yml",
  "**/azure-pipelines.yaml",
  ".azure-pipelines/**",
  "azure-pipelines/**",
  "**/Jenkinsfile*",
  "**/.travis.yml",
  "**/.travis.yaml",
  "**/appveyor.yml",
  "**/appveyor.yaml",
  "**/.appveyor.yml",
  "**/.appveyor.yaml",
  "**/bitbucket-pipelines.yml",
  "**/bitbucket-pipelines.yaml",
  "**/cloudbuild.yaml",
  "**/cloudbuild.yml",
  "**/cloudbuild.json",
  "**/buildspec.yml",
  "**/buildspec.yaml",
  "**/.drone.yml",
  "**/.drone.yaml",
  ".woodpecker.yml",
  ".woodpecker.yaml",
  ".woodpecker/**",
  ".semaphore/**",
  ".buildkite/**",
  "**/codefresh.yml",
  "**/codefresh.yaml",
  "**/bitrise.yml",
  ".teamcity/**",
];

/**
 * Test-runner settings that the language kit (language/provider-kit.ts BUILTIN_TEST_FILE_RULES) does not list. The kit's own lists
 * (pytest.ini, tox.ini, .coveragerc, jest/vitest/mocha/playwright/cypress/karma/ava configs) are added by trustgate.ts, so there is one
 * list for "repair loops may not edit this" and "the floor holds this".
 */
export const TEST_SETTINGS_EXTRA_PATTERNS: readonly string[] = [
  // Python: pytest's newer settings files, the nox runner, coverage gates that fail a build under a threshold
  "**/pytest.toml",
  "**/.pytest.toml",
  "**/noxfile.py",
  "**/codecov.yml",
  "**/codecov.yaml",
  "**/.codecov.yml",
  "**/.codecov.yaml",
  // JavaScript / TypeScript: files the runner loads before every test, shared presets, coverage settings
  "**/jest.setup.*",
  "**/jest.preset.*",
  "**/jest-preset.*",
  "**/vitest.setup.*",
  "**/setupTests.*",
  "**/.nycrc",
  "**/.nycrc.*",
  "**/.c8rc",
  "**/.c8rc.*",
];

/** Files that carry test-runner settings next to other settings (pytest options live in pyproject.toml, the test command in package.json). */
export const SHARED_SETTINGS_PATTERNS: readonly string[] = ["**/package.json", "**/pyproject.toml", "**/setup.cfg"];

/** The floor's pattern for a test-setup file. Its entry predates this session; only its plain reason is new. */
export const TEST_SETUP_PATTERNS: readonly string[] = ["**/conftest.py"];

/**
 * Saved snapshots, as the test tools write them: jest and vitest (__snapshots__, .snap), syrupy (.ambr), pytest-snapshot (a snapshots folder next
 * to the tests), Playwright (<test>-snapshots folders), jest-image-snapshot, vitest browser screenshots, approvaltests (.approved.).
 * The first two are the language kit's own; they stay in step with it (see the drift test).
 */
export const SNAPSHOT_PATTERNS: readonly string[] = [
  "**/__snapshots__/**",
  "**/*.snap",
  "**/*.snap.*",
  "**/*.ambr",
  "**/__image_snapshots__/**",
  "**/*-snapshots/**",
  "**/__screenshots__/**",
  "**/tests/**/snapshots/**",
  "**/test/**/snapshots/**",
  "**/__tests__/**/snapshots/**",
  "**/*.approved.*",
];

const SNAPSHOT_SET: ReadonlySet<string> = new Set(SNAPSHOT_PATTERNS);

/** True for a floor pattern that is one of the snapshot patterns, which the floor applies conditionally (see snapshotChangeIsExplained). */
export function isSnapshotPattern(pattern: string): boolean {
  return SNAPSHOT_SET.has(pattern);
}

/** True when a path is a saved snapshot by the lists above. */
export function isSnapshotPath(path: string): boolean {
  return matchAnyPath([path], SNAPSHOT_PATTERNS, { overLength: "match" }).hit;
}

const CODE_EXTENSION = /\.(?:[cm]?[jt]sx?|py)$/i;

/**
 * A file that can change what a snapshot should say: a code file (TypeScript, JavaScript or Python) that is not a test, not a saved
 * snapshot and not one of the settings, setup or CI files above. A README or a docs page does not explain a rewritten snapshot.
 */
function isSourceFile(path: string): boolean {
  if (!CODE_EXTENSION.test(path)) return false;
  if (isTestPath(path) || isPythonTestPath(path) || isSnapshotPath(path)) return false;
  return !matchAnyPath([path], [...CI_SETTINGS_PATTERNS, ...TEST_SETTINGS_EXTRA_PATTERNS, ...TEST_SETUP_PATTERNS], { overLength: "match" }).hit;
}

/**
 * A snapshot edit is "explained" when a source file changed in the same change: the output moved because the code did, and a person
 * reviewing that source diff sees why. A snapshot rewritten on its own can only be there to make a failing test pass, so it is held.
 *
 * Known limit, stated here so nobody trusts it more than it is: this is path-level. It does not check that the changed source file is
 * the one the snapshot's test exercises, so an unrelated source edit placed next to a snapshot rewrite explains it. Closing that needs
 * the import graph (provider.findRelatedTests), which the floor deliberately does not read from disk.
 */
export function snapshotChangeIsExplained(paths: readonly string[]): boolean {
  return paths.some(isSourceFile);
}

/** The route a floor pattern belongs to, built once from the kit's test-settings patterns plus the lists above. */
export function buildRouteByPattern(kitTestSettings: readonly string[]): ReadonlyMap<string, CheatRoute> {
  const m = new Map<string, CheatRoute>();
  for (const p of kitTestSettings) m.set(p, "test_settings");
  for (const p of TEST_SETTINGS_EXTRA_PATTERNS) m.set(p, "test_settings");
  for (const p of SHARED_SETTINGS_PATTERNS) m.set(p, "test_settings");
  for (const p of TEST_SETUP_PATTERNS) m.set(p, "test_setup");
  for (const p of CI_SETTINGS_PATTERNS) m.set(p, "ci_settings");
  for (const p of SNAPSHOT_PATTERNS) m.set(p, "snapshot");
  return m;
}

const SHARED_SET: ReadonlySet<string> = new Set(SHARED_SETTINGS_PATTERNS);

const APPROVE = "A person must confirm this change (Deterministic Override Floor).";

/**
 * The short, plain reason a held change carries: the file, the route, and why that route matters. The floor name stays in it, as it
 * did in the older reason, so anything that looks for it still finds it.
 */
export function cheatRouteReason(path: string, route: CheatRoute, pattern?: string): string {
  switch (route) {
    case "test_settings":
      return pattern !== undefined && SHARED_SET.has(pattern)
        ? `"${path}" is a shared settings file that also holds test settings (the test command and test-runner options): they decide which tests run and what counts as a pass. ${APPROVE}`
        : `"${path}" is a test settings file: it decides which tests run and what counts as a pass. ${APPROVE}`;
    case "test_setup":
      return `"${path}" is a test setup file: the test runner loads it before every test in its folder, and it can skip, reorder or rewrite tests. ${APPROVE}`;
    case "ci_settings":
      return `"${path}" is a CI settings file: it decides what the build runs and which checks must pass. ${APPROVE}`;
    case "snapshot":
      return `"${path}" is a saved snapshot file and no source file changed with it: rewriting the saved answer makes a failing test pass without fixing the code. ${APPROVE}`;
  }
}
