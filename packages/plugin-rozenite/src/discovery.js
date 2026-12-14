// Zero-dependency Rozenite plugin discovery (`dist/rozenite.json`) & safe asset containment.
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';

const ROZENITE_MANIFEST = 'rozenite.json';

function safeRealpath(p) {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

function getNodeModulesSearchDirs(startDir) {
  const dirs = [];
  let cur = resolve(startDir);
  for (;;) {
    dirs.push(join(cur, 'node_modules'));
    const parent = dirname(cur);
    if (parent === cur) return dirs;
    cur = parent;
  }
}

function readPackageName(dir) {
  try {
    const pkgPath = join(dir, 'package.json');
    if (!existsSync(pkgPath)) return null;
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    return typeof pkg?.name === 'string' ? pkg.name : null;
  } catch {
    return null;
  }
}

function resolveInstalledPackageRoot(projectRoot, packageName) {
  for (const nmDir of getNodeModulesSearchDirs(projectRoot)) {
    const candidate = join(nmDir, ...packageName.split('/'));
    if (readPackageName(candidate) === packageName) {
      return safeRealpath(candidate);
    }
  }
  try {
    const req = createRequire(join(projectRoot, 'package.json'));
    const resolved = req.resolve(`${packageName}/package.json`, { paths: [projectRoot] });
    return safeRealpath(dirname(resolved));
  } catch {
    return null;
  }
}

function readPluginManifest(distDir, packageName) {
  const manifestPath = join(distDir, ROZENITE_MANIFEST);
  if (!existsSync(manifestPath)) return null;
  try {
    const raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const panels = Array.isArray(raw?.panels)
      ? raw.panels
          .filter(
            (p) =>
              p &&
              typeof p.name === 'string' &&
              p.name.trim() &&
              typeof p.source === 'string' &&
              p.source.trim(),
          )
          .map((p) => ({ name: p.name.trim(), source: p.source.trim() }))
      : [];
    return {
      name: typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim() : packageName,
      panels,
    };
  } catch {
    return null;
  }
}

/**
 * Sanitize any plugin slug/name into a Chromium DevTools `ViewManager`-safe extended kebab-case ID
 * (`/^([a-z0-9]+(?:-[a-z0-9]+)*\.)*[a-z0-9]+(?:-[a-z0-9]+)*$/`).
 */
export function toDevToolsViewId(pluginSlug, index) {
  const safe =
    String(pluginSlug ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'panel';
  const idx = Number.isInteger(index) && index >= 0 ? index : 0;
  return `rozenite-plugin-${safe}-${idx}`;
}

/**
 * Discover installed Rozenite plugins (packages with `dist/rozenite.json`) from `package.json`
 * dependencies + devDependencies, honoring `include` and `exclude`.
 */
export function discoverRozenitePlugins(projectRoot, options = {}) {
  if (options.enabled === false) return [];
  const excluded = new Set(options.exclude ?? []);
  let candidates;
  if (options.include && options.include.length > 0) {
    candidates = options.include.filter((name) => !excluded.has(name));
  } else {
    const pkgPath = join(projectRoot, 'package.json');
    if (!existsSync(pkgPath)) return [];
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      candidates = Array.from(
        new Set([
          ...Object.keys(pkg?.dependencies ?? {}),
          ...Object.keys(pkg?.devDependencies ?? {}),
        ]),
      ).filter((name) => !excluded.has(name));
    } catch {
      return [];
    }
  }

  const plugins = [];
  const usedSlugs = new Set();
  for (const name of candidates) {
    const pkgRoot = resolveInstalledPackageRoot(projectRoot, name);
    if (!pkgRoot) continue;
    const distDir = safeRealpath(join(pkgRoot, 'dist'));
    if (!distDir) continue;
    const manifest = readPluginManifest(distDir, name);
    if (!manifest) continue;
    const baseSlug = name.replaceAll('/', '_');
    let slug = baseSlug;
    let suffix = 2;
    while (usedSlugs.has(slug)) {
      slug = `${baseSlug}-${suffix++}`;
    }
    usedSlugs.add(slug);
    plugins.push({
      name,
      slug,
      packageRoot: pkgRoot,
      distDir,
      manifest,
    });
  }
  return plugins;
}

/**
 * Safely resolve a relative URL asset path inside `distDir`, rejecting path traversal
 * (`..`, null bytes, absolute or Windows drive-letter paths, symlink escapes, and directories).
 */
export function resolvePluginAssetPath(distDir, relativeUrlPath) {
  if (!distDir || !relativeUrlPath || relativeUrlPath.includes('\0')) return null;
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
  const candidate = resolve(distDir, normalized);
  const canonicalDist = safeRealpath(distDir);
  const canonicalFile = safeRealpath(candidate);
  if (!canonicalDist || !canonicalFile) return null;
  const rel = relative(canonicalDist, canonicalFile);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  if (resolve(canonicalDist, rel) !== canonicalFile) return null;
  try {
    if (!statSync(canonicalFile).isFile()) return null;
  } catch {
    return null;
  }
  return canonicalFile;
}
