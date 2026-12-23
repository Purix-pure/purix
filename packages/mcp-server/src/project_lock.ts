// The project lock for one writing tool call.
//
// An MCP server is long-lived, and `purix approve`, `purix index` and every other writing command need the same lock while it is
// running, so the server must not hold it between calls. It takes it for each tool that writes and gives it back when the call ends.
// Every commit path checks that this process holds the lock (assertRepoLockHeld), so a writing tool run without it lands nothing.
import { AsyncLocalStorage } from "node:async_hooks";
import { storeExists } from "@purix/core/manifest/store";
import { reconcilePendingOperations } from "@purix/core/state/reconcile";
import { acquireRepoLock, isRepoLockHeld, releaseRepoLock } from "@purix/core/state/repo_lock";

/** Tools that may write into a folder with no Purix store yet. The others have nothing to write there, and must not create one. */
const MAY_CREATE_STATE: ReadonlySet<string> = new Set(["purix_index", "purix_create", "purix_change", "purix_remember"]);

// purix_change runs purix_modify or purix_create through the full tool path: the inner call is already covered.
const covered = new AsyncLocalStorage<true>();
// One writing call at a time in this process: the lock is per process, so two calls could not tell each other apart.
let tail: Promise<unknown> = Promise.resolve();

export function withProjectLock<T>(tool: string, run: () => Promise<T>): Promise<T> {
  if (covered.getStore()) return run();
  const result = tail.then(async () => {
    if (!storeExists() && !MAY_CREATE_STATE.has(tool)) return run();
    const mine = !isRepoLockHeld();
    if (mine) acquireRepoLock();
    try {
      // The same order as a CLI command: the lock first, then finish or roll back whatever the journal says is unfinished.
      if (mine && storeExists()) await reconcilePendingOperations();
      return await covered.run(true, run);
    } finally {
      if (mine) releaseRepoLock();
    }
  });
  tail = result.catch(() => undefined);
  return result;
}
