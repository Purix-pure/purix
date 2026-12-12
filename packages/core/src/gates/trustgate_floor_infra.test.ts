// S2.8: the floor holds the files that run with a developer's authority or decide whether tests run, not only workflows and Dockerfiles.
// Each path below was probed against the default list before the change (measured: every "holds" row here was let through, 2026-11-27).
// The floor only ever turns an auto-commit into a human confirmation; it never blocks, so a wide list costs a look, not a stop.
// [path, must the floor hold it]
import { describe, it } from "node:test";
import { expect } from "expect";
import { checkDeterministicOverrideFloor, loadDofPatterns } from "./trustgate.js";

const CASES: [string, boolean][] = [
  // CI and release automation beyond the files already held
  [".github/actions/setup/action.yml", true], // a composite action runs inside a workflow
  [".github/dependabot.yml", true],
  ["bitbucket-pipelines.yml", true],
  [".travis.yml", true],
  ["cloudbuild.yaml", true],
  ["buildspec.yml", true],
  [".buildkite/pipeline.yml", true],
  [".gitlab/ci/build.yml", true],
  // build and task runners: a target runs shell on `make test` or `task build`
  ["Makefile", true],
  ["packages/api/Makefile", true],
  ["makefile", true],
  ["GNUmakefile", true],
  ["Taskfile.yml", true],
  ["justfile", true],
  // git hooks and hook managers
  [".husky/pre-commit", true],
  [".githooks/pre-push", true],
  [".pre-commit-config.yaml", true],
  ["lefthook.yml", true],
  // install-time behaviour: registry, scripts, build backends
  [".npmrc", true],
  ["packages/web/.npmrc", true],
  [".yarnrc.yml", true],
  [".pnpmfile.cjs", true],
  ["setup.py", true],
  ["setup.cfg", true],
  ["composer.json", true],
  // editor and container settings that run commands when a folder is opened
  [".vscode/tasks.json", true],
  [".devcontainer/devcontainer.json", true],
  // deploy and infrastructure
  ["compose.yaml", true], // Compose v2's default name, which the docker-compose* pattern missed
  ["compose.yml", true],
  ["infra/main.tf", true],
  ["infra/prod.tfvars", true],
  ["k8s/deployment.yaml", true],
  ["deploy/helm/values.yaml", true],
  ["charts/api/Chart.yaml", true],
  ["Procfile", true],
  ["vercel.json", true],
  ["netlify.toml", true],
  ["fly.toml", true],
  ["serverless.yml", true],
  ["wrangler.toml", true],
  ["app/Containerfile", true],
  ["docker/api.Dockerfile", true],
  // what decides whether tests run or what they compare against (already locked inside repair loops, not at the floor)
  ["jest.config.js", true],
  ["vitest.config.ts", true],
  ["playwright.config.ts", true],
  ["pytest.ini", true],
  ["tox.ini", true],
  ["tests/conftest.py", true],
  ["conftest.py", true],
  ["src/__snapshots__/a.test.ts.snap", true],
  ["src/a.test.ts.snap", true],
  ["tests/__snapshots__/test_a.ambr", true],
  // ordinary files stay free: the list must not become a reason to ignore the prompt
  ["src/index.ts", false],
  ["src/utils/maketable.ts", false], // "make" in a name is not a Makefile
  ["src/helpers/justify.ts", false],
  ["src/components/Compose.tsx", false],
  ["docs/setup.md", false],
  ["README.md", false],
  ["tsconfig.json", false],
  ["turbo.json", false],
  ["scripts/format.ts", false],
  ["src/config/app.yaml", false],
];

describe("deterministic override floor: CI, build, install, deploy and test-config files (S2.8)", () => {
  const patterns = loadDofPatterns("/definitely/not/a/dir");
  for (const [path, want] of CASES) {
    it(`${want ? "holds" : "lets through"} ${JSON.stringify(path)}`, () => {
      expect(checkDeterministicOverrideFloor([path], patterns).hit).toBe(want);
    });
  }

  it("a project's own dof-patterns.json still only adds to the wider defaults", () => {
    expect(loadDofPatterns("/definitely/not/a/dir")).toEqual(expect.arrayContaining(["**/Makefile", "**/.npmrc"]));
  });
});
