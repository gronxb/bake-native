// Catalog discovery, param parsing, and WASM asset resolution for the localhost Baked Inspector UI.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { computeHbcIdentity } from '@bake-native/core/host';
import { analyzeBakedBuffer, type BakedDiagnostic, type BakedFileReport } from './baked-inspect.ts';
import { packageRoot } from './package-root.ts';

export interface InspectorScreenEntry {
  id: string;
  label: string;
  screen: string;
  target: string | null;
  isDefault: boolean;
  filePath: string;
  relFile: string;
  bundleDir: string;
  declaredParams: string[];
  declaredSearch: string[];
  hbcPath: string | null;
  manifestPath: string | null;
  summary: {
    ok: boolean;
    valid: boolean;
    bytes: number;
    nodeCount: number;
    cssBytes: number;
    refWidth: number;
    refHeight: number;
    hbcIdentityHex: string | null;
    hbcMatched: boolean | null;
    manifestMatched: boolean | null;
    diagnostics: BakedDiagnostic[];
  };
}

export interface InspectorDynamicScreen {
  screen: string;
  target: string | null;
  declaredParams: string[];
  declaredSearch: string[];
}

export interface InspectorCatalog {
  title: string;
  targetPath: string;
  hasWasm: boolean;
  wasmPath: string | null;
  screens: InspectorScreenEntry[];
  dynamicScreens: InspectorDynamicScreen[];
}

export function resolveStudioWasmPath(extraCandidates: readonly string[] = []): string | null {
  const envPath = process.env.BAKE_STUDIO_WASM?.trim();
  const candidates = [
    ...(envPath ? [resolve(envPath)] : []),
    ...extraCandidates.map((p) => resolve(p)),
    join(packageRoot, 'studio', 'bake-core.wasm'),
    join(packageRoot, 'dist', 'bake-core.wasm'),
    resolve(packageRoot, '..', '..', 'docs', 'public', 'studio', 'bake-core.wasm'),
    resolve(process.cwd(), 'docs', 'public', 'studio', 'bake-core.wasm'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Parse repeatable CLI `--param` flags into `Record<string, string>`.
 * Accepts:
 * - `?tab=recent` -> `search.tab = "recent"`
 * - `:id=42` -> `params.id = "42"`
 * - `search.tab=recent` / `params.id=42` / `title=Home` -> verbatim key
 */
export function parseCliParamFlags(items: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of items) {
    const eq = raw.indexOf('=');
    if (eq <= 0) {
      throw new Error(`--param: expected KEY=VALUE (got ${JSON.stringify(raw)})`);
    }
    const rawKey = raw.slice(0, eq).trim();
    const val = raw.slice(eq + 1);
    if (!rawKey) throw new Error(`--param: empty key in ${JSON.stringify(raw)}`);
    if (rawKey.startsWith('?') && rawKey.length > 1) {
      out[`search.${rawKey.slice(1)}`] = val;
    } else if (rawKey.startsWith(':') && rawKey.length > 1) {
      out[`params.${rawKey.slice(1)}`] = val;
    } else {
      out[rawKey] = val;
    }
  }
  return out;
}

function readJsonSafe(filePath: string): any | null {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function readHbcIdentity(hbcPath: string | null): bigint | null {
  if (!hbcPath || !existsSync(hbcPath)) return null;
  return computeHbcIdentity(readFileSync(hbcPath));
}

function findBundleDirForFile(absFile: string): string {
  const dir = dirname(absFile);
  if (existsSync(join(dir, 'manifest.json')) || existsSync(join(dir, 'app.hbc'))) return dir;
  const parent = dirname(dir);
  if (parent !== dir && (existsSync(join(parent, 'manifest.json')) || existsSync(join(parent, 'app.hbc')))) {
    return parent;
  }
  return dir;
}

function summarizeReport(report: BakedFileReport): InspectorScreenEntry['summary'] {
  return {
    ok: report.ok,
    valid: report.valid,
    bytes: report.bytes,
    nodeCount: report.stats?.nodeCount ?? 0,
    cssBytes: report.sections?.css.bytes ?? 0,
    refWidth: Math.round(report.header?.refWidth ?? 390),
    refHeight: Math.round(report.header?.refHeight ?? 844),
    hbcIdentityHex: report.header?.hbcIdentityHex ?? null,
    hbcMatched: report.pairing.hbcMatched,
    manifestMatched: report.pairing.manifestMatched,
    diagnostics: report.diagnostics,
  };
}

function slugifyId(raw: string, used: Set<string>): string {
  const base =
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'screen';
  let candidate = base;
  let n = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${n++}`;
  }
  used.add(candidate);
  return candidate;
}

function collectBakedFiles(absDir: string): string[] {
  const out: string[] = [];
  if (existsSync(join(absDir, 'frame.baked'))) out.push('frame.baked');
  for (const name of readdirSync(absDir).sort()) {
    if (name !== 'frame.baked' && name.endsWith('.baked')) out.push(name);
  }
  const framesDir = join(absDir, 'frames');
  if (existsSync(framesDir) && statSync(framesDir).isDirectory()) {
    for (const name of readdirSync(framesDir).sort()) {
      if (name.endsWith('.baked')) out.push(`frames/${name}`);
    }
  }
  return out;
}

function isBundleDir(absDir: string): boolean {
  return (
    existsSync(join(absDir, 'frame.baked')) ||
    existsSync(join(absDir, 'manifest.json')) ||
    existsSync(join(absDir, 'frames')) ||
    readdirSync(absDir).some((n) => n.endsWith('.baked'))
  );
}

function scanBundleDir(
  absDir: string,
  usedIds: Set<string>,
  hbcOverride: string | null | undefined,
  includeTargetPrefix: boolean,
): { screens: InspectorScreenEntry[]; dynamicScreens: InspectorDynamicScreen[] } {
  const manifestPath = existsSync(join(absDir, 'manifest.json')) ? join(absDir, 'manifest.json') : null;
  const manifest = manifestPath ? readJsonSafe(manifestPath) : null;
  const manifestFiles: Record<string, string> | null =
    manifest?.files && typeof manifest.files === 'object' ? manifest.files : null;
  const hbcPath = hbcOverride
    ? resolve(hbcOverride)
    : existsSync(join(absDir, 'app.hbc'))
      ? join(absDir, 'app.hbc')
      : null;
  const expectedHbcIdentity = readHbcIdentity(hbcPath);
  const target: string | null =
    typeof manifest?.target === 'string'
      ? manifest.target
      : typeof manifest?.frame?.target === 'string'
        ? manifest.frame.target
        : includeTargetPrefix
          ? basename(absDir)
          : null;
  const defaultScreen = typeof manifest?.defaultScreen === 'string' ? manifest.defaultScreen : null;

  const screens: InspectorScreenEntry[] = [];
  const dynamicScreens: InspectorDynamicScreen[] = [];
  const seenFiles = new Set<string>();

  const addFile = (opts: {
    screen: string;
    relFile: string;
    isDefault: boolean;
    declaredParams?: string[];
    declaredSearch?: string[];
  }) => {
    const rel = opts.relFile.replace(/\\/g, '/');
    const absFile = join(absDir, rel);
    if (!existsSync(absFile)) return;
    seenFiles.add(rel);
    const report = analyzeBakedBuffer(readFileSync(absFile), {
      fileLabel: rel,
      hbcPath,
      expectedHbcIdentity,
      manifestPath,
      manifestFiles,
      manifestRelKey: rel,
    });
    const prefix = includeTargetPrefix && target ? `${target} · ` : '';
    const defaultTag = opts.isDefault ? ' (default)' : '';
    const id = slugifyId(`${target ?? 'bundle'}-${opts.screen}`, usedIds);
    screens.push({
      id,
      label: `${prefix}${opts.screen}${defaultTag}`,
      screen: opts.screen,
      target,
      isDefault: opts.isDefault,
      filePath: absFile,
      relFile: rel,
      bundleDir: absDir,
      declaredParams: opts.declaredParams ?? [],
      declaredSearch: opts.declaredSearch ?? [],
      hbcPath,
      manifestPath,
      summary: summarizeReport(report),
    });
  };

  if (manifest?.screens && typeof manifest.screens === 'object') {
    for (const [name, entry] of Object.entries<any>(manifest.screens)) {
      const declaredParams = Array.isArray(entry?.params) ? entry.params.map(String) : [];
      const declaredSearch = Array.isArray(entry?.search) ? entry.search.map(String) : [];
      if (entry?.baked === false) {
        dynamicScreens.push({ screen: name, target, declaredParams, declaredSearch });
        continue;
      }
      if (typeof entry?.file === 'string') {
        addFile({
          screen: name,
          relFile: entry.file,
          isDefault: name === defaultScreen,
          declaredParams,
          declaredSearch,
        });
      }
    }
    if (manifest.notFound?.file) {
      addFile({ screen: '__notFound', relFile: String(manifest.notFound.file), isDefault: false });
    }
    if (manifest.frame?.file && !seenFiles.has(String(manifest.frame.file))) {
      // Only add root frame.baked if not already represented by defaultScreen
      if (!defaultScreen || !screens.some((s) => s.isDefault)) {
        addFile({
          screen: defaultScreen ?? 'default',
          relFile: String(manifest.frame.file),
          isDefault: true,
        });
      } else {
        seenFiles.add(String(manifest.frame.file));
      }
    }
  } else if (manifest?.frame?.file) {
    addFile({ screen: 'frame.baked', relFile: String(manifest.frame.file), isDefault: true });
  }

  for (const rel of collectBakedFiles(absDir)) {
    if (seenFiles.has(rel)) continue;
    addFile({
      screen: rel === 'frame.baked' ? 'frame.baked' : rel.replace(/^frames\//, '').replace(/\.baked$/, ''),
      relFile: rel,
      isDefault: rel === 'frame.baked' && screens.length === 0,
    });
  }

  // Sort default screen first
  screens.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  return { screens, dynamicScreens };
}

export function discoverInspectorScreens(
  targetPath: string,
  opts: { hbc?: string | null; wasmPath?: string | null } = {},
): InspectorCatalog {
  const abs = resolve(targetPath);
  if (!existsSync(abs)) {
    throw new Error(`path not found: ${targetPath}`);
  }
  if (opts.hbc && !existsSync(resolve(opts.hbc))) {
    throw new Error(`hbc file not found: ${opts.hbc}`);
  }
  const wasmPath = opts.wasmPath !== undefined ? opts.wasmPath : resolveStudioWasmPath();
  const displayTarget = (relative(process.cwd(), abs) || abs).replace(/\\/g, '/');
  const usedIds = new Set<string>();
  const st = statSync(abs);

  if (st.isFile()) {
    const bundleDir = findBundleDirForFile(abs);
    const manifestPath = existsSync(join(bundleDir, 'manifest.json')) ? join(bundleDir, 'manifest.json') : null;
    const manifest = manifestPath ? readJsonSafe(manifestPath) : null;
    const manifestFiles = manifest?.files && typeof manifest.files === 'object' ? manifest.files : null;
    const hbcPath = opts.hbc
      ? resolve(opts.hbc)
      : existsSync(join(bundleDir, 'app.hbc'))
        ? join(bundleDir, 'app.hbc')
        : null;
    const relFile = relative(bundleDir, abs).replace(/\\/g, '/');
    const report = analyzeBakedBuffer(readFileSync(abs), {
      fileLabel: displayTarget,
      hbcPath,
      expectedHbcIdentity: readHbcIdentity(hbcPath),
      manifestPath,
      manifestFiles,
      manifestRelKey: relFile,
    });

    // Find matching manifest screen entry if available so declared params/search show up
    let declaredParams: string[] = [];
    let declaredSearch: string[] = [];
    if (manifest?.screens && typeof manifest.screens === 'object') {
      for (const [name, entry] of Object.entries<any>(manifest.screens)) {
        if (entry?.file === relFile || (relFile === 'frame.baked' && name === manifest.defaultScreen)) {
          declaredParams = Array.isArray(entry?.params) ? entry.params.map(String) : [];
          declaredSearch = Array.isArray(entry?.search) ? entry.search.map(String) : [];
          break;
        }
      }
    }

    return {
      title: basename(abs),
      targetPath: displayTarget,
      hasWasm: Boolean(wasmPath),
      wasmPath,
      screens: [
        {
          id: slugifyId(basename(abs, '.baked'), usedIds),
          label: basename(abs),
          screen: basename(abs, '.baked'),
          target: typeof manifest?.target === 'string' ? manifest.target : null,
          isDefault: true,
          filePath: abs,
          relFile,
          bundleDir,
          declaredParams,
          declaredSearch,
          hbcPath,
          manifestPath,
          summary: summarizeReport(report),
        },
      ],
      dynamicScreens: [],
    };
  }

  if (isBundleDir(abs)) {
    const { screens, dynamicScreens } = scanBundleDir(abs, usedIds, opts.hbc, false);
    return {
      title: displayTarget,
      targetPath: displayTarget,
      hasWasm: Boolean(wasmPath),
      wasmPath,
      screens,
      dynamicScreens,
    };
  }

  const allScreens: InspectorScreenEntry[] = [];
  const allDynamic: InspectorDynamicScreen[] = [];
  for (const name of readdirSync(abs).sort()) {
    const child = join(abs, name);
    try {
      if (!statSync(child).isDirectory()) continue;
    } catch {
      continue;
    }
    if (isBundleDir(child)) {
      const scanned = scanBundleDir(child, usedIds, opts.hbc, true);
      allScreens.push(...scanned.screens);
      allDynamic.push(...scanned.dynamicScreens);
    }
  }
  return {
    title: displayTarget,
    targetPath: displayTarget,
    hasWasm: Boolean(wasmPath),
    wasmPath,
    screens: allScreens,
    dynamicScreens: allDynamic,
  };
}
