// Zero-dependency Chromium DevTools frontend archive downloader, SHA-512 verifier, and atomic extractor.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CACHE_MARKER, UPSTREAM_SOURCE } from './manifest.js';
import { getUserCacheFrontendDir, isValidFrontendDir, resolveFrontendDir } from './paths.js';
import { stageEntries, stagingId } from './staging.js';
import { extractTarGzEntries } from './tar.js';

const inFlightHydrations = new Map();

/** Verify a buffer matches an SRI `sha512-<base64>` digest using constant-time comparison. */
export function verifySha512Integrity(buffer, expectedIntegrity) {
  if (typeof expectedIntegrity !== 'string' || !expectedIntegrity.startsWith('sha512-')) {
    return false;
  }
  const expectedB64 = expectedIntegrity.slice('sha512-'.length).trim();
  const actualB64 = createHash('sha512').update(buffer).digest('base64');
  const a = Buffer.from(actualB64, 'utf8');
  const b = Buffer.from(expectedB64, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Check whether `targetDir` was staged from the exact pinned archive by the current staging rules. */
export function hasMatchingMarker(targetDir, source = UPSTREAM_SOURCE) {
  if (!isValidFrontendDir(targetDir)) return false;
  const markerPath = join(targetDir, CACHE_MARKER);
  if (!existsSync(markerPath)) return false;
  try {
    const marker = JSON.parse(readFileSync(markerPath, 'utf8'));
    return (
      marker?.version === source.version &&
      marker?.integrity === source.integrity &&
      marker?.staging === stagingId(source)
    );
  } catch {
    return false;
  }
}

const DEFAULT_FETCH_TIMEOUT_MS = 30_000;
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;

async function renameWithRetry(from, to, attempts = 5) {
  for (let i = 0; i < attempts; i++) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      const code = err?.code;
      if ((code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') && i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 40 * (i + 1)));
        continue;
      }
      throw err;
    }
  }
}

/**
 * Download, SHA-512 verify, and atomically extract the pinned Chromium DevTools frontend
 * into `targetDir`. Skips work when `targetDir` already matches the pinned marker unless
 * `force: true` is passed.
 */
export async function hydrateFrontend(targetDir, options = {}) {
  const source = options.source ?? UPSTREAM_SOURCE;
  const force = Boolean(options.force);
  if (!force && hasMatchingMarker(targetDir, source)) {
    return { dir: targetDir, cached: true, fileCount: 0 };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Global fetch is unavailable; cannot download Chromium DevTools frontend.');
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
  const response = await fetchImpl(source.url, signal ? { signal } : undefined);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch Chromium DevTools frontend (${response.status} ${response.statusText}): ${source.url}`,
    );
  }
  const declaredLen = Number(response.headers?.get?.('content-length') ?? 0);
  if (Number.isFinite(declaredLen) && declaredLen > MAX_DOWNLOAD_BYTES) {
    throw new Error(`Chromium DevTools archive exceeds maximum size (${declaredLen} bytes)`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_DOWNLOAD_BYTES) {
    throw new Error(`Chromium DevTools archive exceeds maximum size (${buffer.length} bytes)`);
  }
  if (!verifySha512Integrity(buffer, source.integrity)) {
    throw new Error(`SHA-512 integrity check failed for ${source.url}`);
  }

  const entries = stageEntries(extractTarGzEntries(buffer, { stripPrefix: source.stripPrefix }), source);
  if (!entries.some((e) => e.relPath === source.defaultEntrypoint)) {
    throw new Error(`Archive is missing expected entrypoint "${source.defaultEntrypoint}"`);
  }

  const parentDir = dirname(targetDir);
  mkdirSync(parentDir, { recursive: true });
  const stageDir = join(parentDir, `.front_end-stage-${process.pid}-${randomBytes(4).toString('hex')}`);
  let backupDir = null;
  try {
    mkdirSync(stageDir, { recursive: true });
    for (const entry of entries) {
      const dest = join(stageDir, entry.relPath);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, entry.data);
    }
    writeFileSync(
      join(stageDir, CACHE_MARKER),
      JSON.stringify(
        {
          name: source.name,
          version: source.version,
          license: source.license,
          integrity: source.integrity,
          staging: stagingId(source),
          fileCount: entries.length,
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
    // Re-check before swap in case a concurrent process already hydrated the exact same version.
    if (!force && hasMatchingMarker(targetDir, source)) {
      rmSync(stageDir, { recursive: true, force: true });
      return { dir: targetDir, cached: true, fileCount: 0 };
    }
    if (existsSync(targetDir)) {
      backupDir = join(parentDir, `.front_end-old-${process.pid}-${randomBytes(4).toString('hex')}`);
      await renameWithRetry(targetDir, backupDir);
    }
    try {
      await renameWithRetry(stageDir, targetDir);
    } catch (err) {
      const code = err?.code;
      if ((code === 'EEXIST' || code === 'ENOTEMPTY') && !force && hasMatchingMarker(targetDir, source)) {
        rmSync(stageDir, { recursive: true, force: true });
        if (backupDir) rmSync(backupDir, { recursive: true, force: true });
        return { dir: targetDir, cached: true, fileCount: 0 };
      }
      if (backupDir && !existsSync(targetDir) && existsSync(backupDir)) {
        try {
          renameSync(backupDir, targetDir);
        } catch {}
      }
      throw err;
    }
    if (backupDir) {
      rmSync(backupDir, { recursive: true, force: true });
    }
  } catch (err) {
    rmSync(stageDir, { recursive: true, force: true });
    throw err;
  }

  return { dir: targetDir, cached: false, fileCount: entries.length };
}

/**
 * Return an existing Chromium DevTools frontend directory, or download it once into
 * `~/.bake/debugger-frontend/<version>-<staging id>/front_end` when `autoDownload` is not false.
 * Concurrent calls for the same cache path share one in-flight download.
 */
export async function ensureFrontendDir(options = {}) {
  const existing = resolveFrontendDir(options);
  if (existing) return existing;
  if (options.autoDownload === false) return null;

  const cacheDir = options.cacheDir ?? getUserCacheFrontendDir(options);
  let pending = inFlightHydrations.get(cacheDir);
  if (!pending) {
    pending = hydrateFrontend(cacheDir, options)
      .then((res) => res.dir)
      .finally(() => {
        inFlightHydrations.delete(cacheDir);
      });
    inFlightHydrations.set(cacheDir, pending);
  }
  return pending;
}
