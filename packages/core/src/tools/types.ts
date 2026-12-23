// packages/core/src/tools/types.ts
//
// ADR-060: the vocabulary of the tools broker. Types only — no behaviour, no I/O.
//
// NEUTRALITY (ADR-060 D5, PURIX-14 decision 7): nothing in these types, in the catalog entry,
// or in the resolver input may carry a commercial relationship with a tool's vendor. Ranking
// inputs are exactly: does the project already use it, is it already installed, the catalog's
// own static priority, and the id. A test (resolver.test.ts) scans this file and resolver.ts to
// keep it that way.

export type ToolGroup = "language" | "testing" | "coding" | "maintenance";

/** What a caller needs done. Callers ask for a capability, never for a tool name. */
export type Capability = "type-check" | "run-tests" | "lint" | "dep-audit" | "code-scan";

export type Platform = "linux" | "darwin" | "win32";

/**
 * pip-venv and npm-ci install from a registry through a hashed lock. release-binary (round 5, S4.10) downloads one pinned URL per
 * platform and CPU, checks the sha256 and the size pinned in the catalog lock, and unpacks one named member into the tool folder.
 */
export type InstallMethod = "pip-venv" | "npm-ci" | "release-binary";

export interface CatalogEntry {
  id: string;
  displayName: string;
  description: string;
  group: ToolGroup;
  capabilities: Capability[];
  /** Language ids as used by language packs: "python", "typescript". */
  languages: string[];
  platforms: Platform[];
  method: InstallMethod;
  /** Registry package name (PyPI or npm). */
  package: string;
  /** Exact version. Never a range. */
  version: string;
  /** pip only: extra exact pins locked into the same environment (a plugin of the tool, e.g. pytest-cov for pytest). */
  alsoInstall?: string[];
  /** Executable name inside the tool's own folder (no extension). */
  bin: string;
  license: string;
  /** ISO timestamp of the registry release of `version` (earliest file for PyPI). */
  releasedAt: string;
  /** Static catalog order within equal footing; lower is earlier. */
  priority: number;
  /**
   * The exact files written next to the install: pip -> requirements.txt (universal, fully hashed);
   * npm -> package.json + package-lock.json (sha512 integrity).
   */
  files: Record<string, string>;
  /** sha256 over `files` (see hashLockFiles in catalog.ts). */
  lockSha256: string;
  /**
   * pip-venv only (round 5, S4.10 / pyright): the npm package the Python tool downloads for itself the first time it runs (pyright-python
   * fetches `pyright` from npm). It is installed at install time from the entry's own `runtime.package.json` and
   * `runtime.package-lock.json` (sha512 integrity, `npm ci --ignore-scripts`) into a cache folder the tool is pointed at, so nothing is
   * downloaded when the tool runs.
   */
  npmRuntime?: { package: string; version: string };
}

/** release-binary: what `files["release.lock.json"]` holds (see tools/release_lock.ts). One asset per "<platform>-<arch>". */
export interface ReleaseAsset {
  url: string;
  /** Lower-case hex sha256 of the downloaded file, computed by Purix's own download check. */
  sha256: string;
  /** Exact byte length of the download. A shorter or longer file is refused even if it were to hash the same. */
  size: number;
  archive: "raw" | "tar.gz" | "zip";
  /** For tar.gz and zip: the one member to unpack (a relative path inside the archive). Ignored for raw. */
  member?: string;
}
export interface ReleaseLock {
  schema: 1;
  assets: Record<string, ReleaseAsset>;
}

export interface ToolNeed {
  capability: Capability;
  language: string;
}

export interface ProjectSignals {
  /** Catalog ids the project itself already declares (package.json, pyproject, requirements). */
  declaredIds: ReadonlySet<string>;
  /** Catalog ids whose binary already exists inside the project (npm only: node_modules/.bin). */
  projectBinaryIds: ReadonlySet<string>;
}

export interface Candidate {
  entry: CatalogEntry;
  /** Why this candidate is where it is, in the order the ranking applied them. */
  reasons: string[];
  usedByProject: boolean;
  installedByPurix: boolean;
}

export type NeedState = "installed" | "project-provided" | "missing" | "no-candidate";

export interface PlannedNeed {
  need: ToolNeed;
  state: NeedState;
  chosen: Candidate | null;
  candidates: Candidate[];
  note?: string;
  /** For a project-provided tool: the version installed in the project, or null when it cannot be read. Never the catalog's pin. */
  projectVersion?: string | null;
}

export interface PlanResult {
  needs: PlannedNeed[];
}

export interface LockRecord {
  id: string;
  package: string;
  version: string;
  method: InstallMethod;
  lockSha256: string;
  installedAt: string;
  /** Path relative to the tool's folder, forward slashes. */
  binRelPath: string;
}

export interface LockFile {
  version: 1;
  records: LockRecord[];
}

export interface PendingRequest {
  id: string;
  toolId: string;
  requestedAt: string;
  origin: "agent" | "cli";
  /** Untrusted free text from the requester, length-capped, control characters removed. */
  reason: string;
  status: "pending";
}

export type RefusalReason =
  | "unknown-tool"
  | "unsupported-platform"
  | "too-new"
  | "lock-hash-mismatch"
  | "lock-invalid"
  | "runtime-missing"
  | "command-failed"
  /** The install command ran past its time limit and was stopped. Infrastructure, not a problem with the tool or the project. */
  | "install-timeout"
  /** The install command printed more than its output cap, or the machine ran out of memory, handles or processes. Infrastructure. */
  | "install-limit"
  /** Another install (or removal) of the same tool is running. */
  | "install-in-progress"
  | "bin-missing"
  | "consent-declined"
  | "no-consent-gate"
  | "audit-unavailable"
  | "state-corrupt"
  | "unknown-request"
  /** release-binary: the download could not be completed (network, status, over the size limit). Infrastructure. */
  | "download-failed"
  /** release-binary: the download's sha256 or size is not the one pinned in the catalog lock. The file is deleted and nothing is unpacked. */
  | "download-mismatch"
  /** release-binary: the archive does not hold the pinned member, holds it as something other than a plain file, or cannot be read. */
  | "unpack-failed";
