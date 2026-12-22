import { randomUUID } from 'node:crypto';
import { closeSync, constants, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { targetSelected } from '../mobile-run.ts';
import type { Env } from './types.ts';
import {
  classifyLockContention,
  DEFAULT_CORRUPT_GRACE_MS,
  DEFAULT_WINDOWS_LOCK_POLL_MS,
  formatLockOwner,
  parseLockOwner,
  parseWindowsLockTimeoutMs,
  type Release,
  waitForWindowsHost,
  type WindowsLockOwner,
  windowsRun,
} from './windows-policy.ts';

export type { Release, WindowsLockOwner } from './windows-policy.ts';

export const DEFAULT_WINDOWS_LOCK_FILE = join(tmpdir(), 'bake-native-windows-desktop.lock');

export function windowsLockFile(env: Env = process.env): string {
  return env.E2E_WINDOWS_LOCK_FILE?.trim() || DEFAULT_WINDOWS_LOCK_FILE;
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EPERM') return true;
    if (code === 'ESRCH') return false;
    throw error;
  }
}

function readLockSnapshot(file: string, now: () => number): { raw: string; ageMs: number } | undefined {
  let stat;
  try {
    stat = statSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  if (stat.isDirectory()) {
    const error = new Error(`EISDIR: illegal operation on a directory, open '${file}'`) as NodeJS.ErrnoException;
    error.code = 'EISDIR';
    throw error;
  }
  try {
    const raw = readFileSync(file, 'utf8');
    return { raw, ageMs: Math.max(0, now() - stat.mtimeMs) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function safeUnlink(file: string): void {
  try {
    unlinkSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/**
 * Reclaim a stale lock under a short-lived `.reclaim` sidecar mutex, re-verifying after acquiring
 * the sidecar that the lock file is still stale (never unlinking a newly acquired live lock).
 */
function tryReclaimStaleLock(
  file: string,
  isAlive: (pid: number) => boolean,
  now: () => number,
  corruptGraceMs: number,
): boolean {
  const reclaimFile = `${file}.reclaim`;
  let fd: number | undefined;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fd = openSync(reclaimFile, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR, 0o600);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        const stat = statSync(reclaimFile);
        if (Math.max(0, now() - stat.mtimeMs) < corruptGraceMs) return false;
        safeUnlink(reclaimFile);
      } catch (statError) {
        if ((statError as NodeJS.ErrnoException).code !== 'ENOENT') throw statError;
      }
    }
  }
  if (fd === undefined) return false;
  try {
    writeFileSync(fd, String(process.pid));
    closeSync(fd);
    fd = undefined;
    const snapshot = readLockSnapshot(file, now);
    if (!snapshot) return true;
    const state = classifyLockContention(snapshot.raw, snapshot.ageMs, isAlive, corruptGraceMs);
    if (state.kind !== 'stale') return false;
    safeUnlink(file);
    return true;
  } finally {
    if (fd !== undefined) closeSync(fd);
    safeUnlink(reclaimFile);
  }
}

export interface TryWindowsHostOptions {
  owner?: WindowsLockOwner;
  isAlive?: (pid: number) => boolean;
  now?: () => number;
  corruptGraceMs?: number;
}

function makeOwner(now: () => number): WindowsLockOwner {
  return {
    pid: process.pid,
    token: randomUUID(),
    cwd: process.cwd(),
    since: new Date(now()).toISOString(),
  };
}

/**
 * Atomically acquire the cross-process Windows desktop E2E lock via `O_CREAT | O_EXCL`. Reclaims a
 * lock left behind by a dead PID; returns `undefined` if a live process holds it.
 */
export function tryWindowsHost(file: string, options: TryWindowsHostOptions = {}): Release | undefined {
  const isAlive = options.isAlive ?? isPidAlive;
  const now = options.now ?? Date.now;
  const corruptGraceMs = options.corruptGraceMs ?? DEFAULT_CORRUPT_GRACE_MS;
  const owner = options.owner ?? makeOwner(now);

  mkdirSync(dirname(file), { recursive: true });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    let fd: number;
    try {
      fd = openSync(file, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR, 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const snapshot = readLockSnapshot(file, now);
      if (!snapshot) continue;
      const state = classifyLockContention(snapshot.raw, snapshot.ageMs, isAlive, corruptGraceMs);
      if (state.kind !== 'stale') return undefined;
      if (!tryReclaimStaleLock(file, isAlive, now, corruptGraceMs)) return undefined;
      continue;
    }

    try {
      writeFileSync(fd, JSON.stringify(owner));
      closeSync(fd);
    } catch (error) {
      try {
        closeSync(fd);
      } catch {
        // Ignore secondary close failure.
      }
      safeUnlink(file);
      throw error;
    }

    let released = false;
    return () => {
      if (released) return;
      released = true;
      try {
        const current = parseLockOwner(readFileSync(file, 'utf8'));
        if (current && current.token !== owner.token) return;
        safeUnlink(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          // Best-effort cleanup during exit; never mask process exit status.
        }
      }
    };
  }
  return undefined;
}

function describeHolder(file: string): string {
  try {
    const raw = readFileSync(file, 'utf8');
    return formatLockOwner(parseLockOwner(raw), raw);
  } catch {
    return 'unknown owner';
  }
}

export interface AcquireWindowsHostOptions extends TryWindowsHostOptions {
  env?: Env;
  file?: string;
  timeoutMs?: number;
  pollMs?: number;
}

export async function acquireWindowsHost(options: AcquireWindowsHostOptions = {}): Promise<Release> {
  const env = options.env ?? process.env;
  const file = options.file ?? windowsLockFile(env);
  const timeoutMs = options.timeoutMs ?? parseWindowsLockTimeoutMs(env);
  const pollMs = options.pollMs ?? DEFAULT_WINDOWS_LOCK_POLL_MS;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    return await waitForWindowsHost({
      tryLock: () => tryWindowsHost(file, options),
      wait: (ms) => delay(ms, undefined, { signal: controller.signal }),
      announce: () => console.error(`Waiting for the Windows desktop E2E lock at ${file} (${describeHolder(file)})`),
      formatTimeout: (elapsedMs) =>
        `Timed out after ${elapsedMs}ms waiting for Windows desktop E2E lock at ${file} (held by ${describeHolder(file)})`,
      timeoutMs,
      pollMs,
      now: options.now,
    });
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}

/**
 * Release the lock cleanly on normal exit and on SIGINT/SIGTERM (keeping the lock held through a
 * runner's own graceful shutdown if one is installed, so cleanup finishes before the next run).
 */
export function bindWindowsHostRelease(release: Release): Release {
  const signals: NodeJS.Signals[] =
    process.platform === 'win32' ? ['SIGINT', 'SIGTERM', 'SIGBREAK'] : ['SIGINT', 'SIGTERM'];
  const handlers = new Map<NodeJS.Signals, () => void>();
  let releaseAndCleanup: () => void;
  const cleanup = () => {
    process.off('exit', releaseAndCleanup);
    for (const [signal, handler] of handlers) process.off(signal, handler);
    handlers.clear();
  };
  releaseAndCleanup = () => {
    cleanup();
    release();
  };
  process.once('exit', releaseAndCleanup);
  for (const signal of signals) {
    const handler = () => {
      process.off(signal, handler);
      handlers.delete(signal);
      if (process.listenerCount(signal) === 0) {
        releaseAndCleanup();
        process.kill(process.pid, signal);
      }
    };
    handlers.set(signal, handler);
    process.on(signal, handler);
  }
  return releaseAndCleanup;
}

/**
 * Run an ad-hoc Windows desktop host launch while holding the same cross-process desktop lock used
 * by `pnpm e2e:windows` and `pipeline.windows.config.ts`, releasing on completion, error, or exit.
 */
export async function withWindowsHostLock<T>(
  fn: () => Promise<T> | T,
  options: AcquireWindowsHostOptions = {},
): Promise<T> {
  const release = bindWindowsHostRelease(await acquireWindowsHost(options));
  try {
    return await fn();
  } finally {
    release();
  }
}

export async function prepareWindowsHost(
  env: Env = process.env,
  argv: readonly string[] = process.argv,
  options: { selected?: boolean; platform?: NodeJS.Platform } = {},
): Promise<Release> {
  const selected = options.selected ?? targetSelected('windows', argv);
  const platform = options.platform ?? process.platform;
  if (!windowsRun(argv, typeof process.send !== 'function', selected, platform)) return () => {};
  const release = await acquireWindowsHost({ env });
  return bindWindowsHostRelease(release);
}
