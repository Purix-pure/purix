// packages/cli/src/cli/commands/githooks.ts
//
// `purix git-hooks` (S6.1): git pre-commit and pre-push hooks that run `purix check`. Formats what @purix/core/hooks/git_hooks returns.
// Separate from `purix hooks`, which wires the edit-blocking hook into coding agents.
import type { Command } from "commander";

type Report = import("@purix/core/hooks/git_hooks").GitHooksReport;

function print(r: Report): void {
  if (r.problem !== undefined) console.error(r.problem);
  for (const h of r.hooks) {
    console.log(`${h.name}: ${h.message}`);
    if (h.manual !== undefined) console.log(`  ${h.manual}`);
  }
}

export function registerGitHooksCommands(program: Command) {
  const cmd = program.command("git-hooks").description("Run `purix check` from git's pre-commit and pre-push hooks (never overwrites a hook you already have)");

  cmd
    .command("install")
    .description("Add pre-commit and pre-push hooks that run purix check")
    .option("--strict", "Run `purix check --strict` (counts nothing-governed and pending as failures; suits CI more than every commit)")
    .action(async (opts: { strict?: boolean }) => {
      const { installGitHooks } = await import("@purix/core/hooks/git_hooks");
      const r = installGitHooks(process.cwd(), { strict: opts.strict === true });
      print(r);
      if (r.ok) console.log("\n`git commit --no-verify` and `git push --no-verify` skip them. Remove them with `purix git-hooks uninstall`.");
      process.exitCode = r.ok ? 0 : 1;
    });

  cmd
    .command("uninstall")
    .description("Remove the hooks Purix added (a hook that is not Purix's is left alone)")
    .action(async () => {
      const { uninstallGitHooks } = await import("@purix/core/hooks/git_hooks");
      const r = uninstallGitHooks(process.cwd());
      print(r);
      process.exitCode = r.ok ? 0 : 1;
    });

  cmd
    .command("status")
    .description("Show which git hooks run purix check")
    .action(async () => {
      const { readGitHooksSummary } = await import("@purix/core/hooks/git_hooks");
      const s = readGitHooksSummary(process.cwd());
      if (s.kind === "no-repo") console.log("Not inside a git repository.");
      else if (s.kind === "hooks-path") console.log(`core.hooksPath is set (${s.path}); git does not read .git/hooks.`);
      else if (s.kind === "unreadable") console.log(`Could not read the git hooks: ${s.reason}`);
      else {
        console.log(`Running purix check: ${s.installed.length ? s.installed.join(", ") : "none"}`);
        if (s.missing.length) console.log(`Not running it:      ${s.missing.join(", ")}`);
      }
    });
}
