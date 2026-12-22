import type { Env } from './types.ts';

export const DEFAULT_WINDOWS_LOCK_TIMEOUT_MS = 10 * 60 * 1000;
export const DEFAULT_WINDOWS_LOCK_POLL_MS = 250;
export const DEFAULT_CORRUPT_GRACE_MS = 5_000;

export interface WindowsLockOwner {
  pid: number;
  token: string;
  cwd: string;
  since: string;
}

export type LockContention =
  | { kind: 'live'; owner: WindowsLockOwner }
  | { kind: 'stale'; reason: string; owner?: WindowsLockOwner }
  | { kind: 'initializing' };

export type Release = () => void;

/**
 * Only the runner's main process on Windows reserves the single Windows desktop session, and only
 * when `run` targets Windows (never `web`, `macos`, `ios`, `android`, `e2e list`, or workers).
 */
export function windowsRun(
  argv: readonly string[],
  main: boolean,
  selected: boolean,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === 'win32' && main && selected && argv.includes('run');
}

export function parseWindowsLockTimeoutMs(env: Env, fallback = DEFAULT_WINDOWS_LOCK_TIMEOUT_MS): number {
  const raw = env.E2E_WINDOWS_LOCK_TIMEOUT_MS?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`E2E_WINDOWS_LOCK_TIMEOUT_MS=${raw}: expected a positive number of milliseconds`);
  }
  return parsed;
}

export function parseLockOwner(raw: string): WindowsLockOwner | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== 'object') return undefined;
  const candidate = parsed as Record<string, unknown>;
  if (
    typeof candidate.pid !== 'number' ||
    !Number.isInteger(candidate.pid) ||
    candidate.pid <= 0 ||
    typeof candidate.token !== 'string' ||
    !candidate.token ||
    typeof candidate.cwd !== 'string' ||
    typeof candidate.since !== 'string'
  ) {
    return undefined;
  }
  return {
    pid: candidate.pid,
    token: candidate.token,
    cwd: candidate.cwd,
    since: candidate.since,
  };
}

export function formatLockOwner(owner: WindowsLockOwner | undefined, raw?: string): string {
  if (owner) return `pid ${owner.pid}, cwd ${owner.cwd}, since ${owner.since}`;
  const trimmed = raw?.trim();
  return trimmed ? trimmed.slice(0, 200) : 'unknown owner';
}

/**
 * Classify an existing lock file: live owner (wait), dead PID or abandoned corrupt file (reclaim),
 * or freshly created file whose owner is still writing metadata (wait briefly, never unlink).
 */
export function classifyLockContention(
  raw: string | undefined,
  ageMs: number,
  isAlive: (pid: number) => boolean,
  corruptGraceMs = DEFAULT_CORRUPT_GRACE_MS,
): LockContention {
  const owner = raw === undefined ? undefined : parseLockOwner(raw);
  if (owner) {
    if (isAlive(owner.pid)) return { kind: 'live', owner };
    return { kind: 'stale', reason: `owner pid ${owner.pid} is not running`, owner };
  }
  if (ageMs >= corruptGraceMs) {
    return { kind: 'stale', reason: `unreadable lock metadata older than ${corruptGraceMs}ms` };
  }
  return { kind: 'initializing' };
}

export interface WaitForWindowsHostOptions {
  tryLock: () => Release | undefined;
  wait: (ms: number) => Promise<void>;
  announce: () => void;
  formatTimeout: (elapsedMs: number) => string;
  timeoutMs: number;
  pollMs: number;
  now?: () => number;
}

/**
 * Wait up to `timeoutMs` for the Windows desktop E2E lock. Only contention retries; any I/O or
 * permission error propagates immediately.
 */
export async function waitForWindowsHost({
  tryLock,
  wait,
  announce,
  formatTimeout,
  timeoutMs,
  pollMs,
  now = Date.now,
}: WaitForWindowsHostOptions): Promise<Release> {
  const startedAt = now();
  let announced = false;
  for (;;) {
    const release = tryLock();
    if (release) return release;
    const elapsed = Math.max(0, now() - startedAt);
    if (elapsed >= timeoutMs) throw new Error(formatTimeout(elapsed));
    if (!announced) {
      announce();
      announced = true;
    }
    const remaining = Math.max(1, timeoutMs - elapsed);
    await wait(Math.min(pollMs, remaining));
  }
}
