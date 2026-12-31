// Path resolution, safe asset containment, and MIME types for @bake-native/debugger-frontend.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UPSTREAM_SOURCE } from './manifest.js';
import { stagingId } from './staging.js';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function safeRealpath(p) {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

/** Package-local staged Chromium DevTools frontend directory (`dist/front_end`). */
export function getPackageFrontendDir() {
  return join(PACKAGE_ROOT, 'dist', 'front_end');
}

/** Per-user cache directory (`~/.bake/debugger-frontend/<version>-<staging id>/front_end`): other staging rules, other directory. */
export function getUserCacheFrontendDir(options = {}) {
  const home = options.homeDir ?? homedir();
  const version = options.version ?? `${UPSTREAM_SOURCE.version}-${stagingId(UPSTREAM_SOURCE)}`;
  return join(home, '.bake', 'debugger-frontend', version, 'front_end');
}

/** Returns true when `dir` exists and contains the required Chromium DevTools entrypoints. */
export function isValidFrontendDir(dir) {
  if (!dir) return false;
  return existsSync(join(dir, UPSTREAM_SOURCE.defaultEntrypoint)) && existsSync(join(dir, 'js_app.html'));
}

/**
 * Resolve an existing Chromium DevTools frontend directory without touching the network:
 *   1. Explicit `overrideDir` option or `BAKE_DEBUGGER_FRONTEND_PATH` env var
 *   2. Package-bundled `dist/front_end` (present after `build` and in published npm tarballs)
 *   3. User cache (`getUserCacheFrontendDir`)
 */
export function resolveFrontendDir(options = {}) {
  const env = options.env ?? process.env;
  const override = options.overrideDir ?? env.BAKE_DEBUGGER_FRONTEND_PATH?.trim();
  if (override && isValidFrontendDir(override)) {
    return resolve(override);
  }
  const pkgDir = options.packageDir ?? getPackageFrontendDir();
  if (isValidFrontendDir(pkgDir)) {
    return pkgDir;
  }
  const cacheDir = options.cacheDir ?? getUserCacheFrontendDir(options);
  if (isValidFrontendDir(cacheDir)) {
    return cacheDir;
  }
  return null;
}

/**
 * Safely resolve a URL-relative path inside `frontendDir`, rejecting path traversal
 * (`..`, null bytes, absolute or Windows drive-letter paths, symlink escapes, and directories).
 */
export function resolveFrontendAsset(frontendDir, relativeUrlPath) {
  if (!frontendDir || !relativeUrlPath || relativeUrlPath.includes('\0')) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(relativeUrlPath);
  } catch {
    return null;
  }
  if (
    decoded.includes('\0') ||
    decoded.startsWith('/') ||
    decoded.startsWith('\\') ||
    isAbsolute(decoded) ||
    /^[a-zA-Z]:/.test(decoded)
  ) {
    return null;
  }
  const normalized = normalize(decoded).replace(/^([/\\])+/, '');
  if (
    !normalized ||
    normalized === '.' ||
    normalized === '..' ||
    normalized.startsWith(`..${sep}`) ||
    normalized.includes(`${sep}..${sep}`) ||
    isAbsolute(normalized) ||
    /^[a-zA-Z]:/.test(normalized)
  ) {
    return null;
  }
  const candidate = resolve(frontendDir, normalized);
  const canonicalRoot = safeRealpath(frontendDir);
  const canonicalFile = safeRealpath(candidate);
  if (!canonicalRoot || !canonicalFile) return null;
  const rel = relative(canonicalRoot, canonicalFile);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  if (resolve(canonicalRoot, rel) !== canonicalFile) return null;
  try {
    if (!statSync(canonicalFile).isFile()) return null;
  } catch {
    return null;
  }
  return canonicalFile;
}

/** Content-Type header value for a static DevTools frontend file. */
export function mimeTypeForPath(filePath) {
  return MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}
