// packages/cli/src/cli/legacy_commands.ts
//
// S1.5 (master plan, round 2, decision D1 not yet ratified): `purix change` is the front door. `create` and `modify` keep working with
// the same flags and the same output, but are hidden from help and print one line saying what replaces them (option b: no removal).
// To un-hide them, set LEGACY_COMMANDS_HIDDEN to false: help lists them again and the notice stops. Nothing else changes.
export const LEGACY_COMMANDS_HIDDEN = true;

/** The one line a hidden command prints (to stderr, so nothing that reads its normal output sees it). Empty when the commands are not hidden. */
export function legacyNotice(command: "create" | "modify"): string {
  if (!LEGACY_COMMANDS_HIDDEN) return "";
  return command === "create"
    ? `Note: "purix create" still works but is being replaced by: purix change "<what you want to build>"`
    : `Note: "purix modify" still works but is being replaced by: purix change "<what to change>" [--component <id>]`;
}
