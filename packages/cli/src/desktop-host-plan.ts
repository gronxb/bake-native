// Desktop host selection (prebuilt vs source Cargo build) and toolchain runtime notices.
// Pure decision logic separated from filesystem/process I/O so every rule is unit-testable.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { COMPAT, toolchainDir as installedToolchainDir, toolchainFor } from './compat.js';
import { NOTICES, NOTICES_JSON, readNoticesJson, type NoticeComponent } from './notices.ts';
import { classify, desktopViewDefinition, targetFiles } from '@bake-native/codegen';

export type DesktopTarget = 'mac' | 'windows';

/** Modules built directly into the prebuilt GPUI desktop host (`bakenative-app`, `builtin_modules.js`). */
export const GPUI_BUILTIN_MODULES = new Set([
  'Platform',
  'Clipboard',
  'Linking',
  'Share',
  'BakeDialogs',
  'HttpStream',
  'Storage',
]);

/** Windows DLLs loaded by `bakenative-app.exe` and shipped in `@bake-native/toolchain-win32-x64/bin`. */
export const WINDOWS_HERMES_DLLS = ['bakenative_hermes.dll', 'hermesvm.dll'] as const;
export const WINDOWS_VC_DLLS = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'] as const;

export interface DesktopCustomRequirements {
  needsSourceBuild: boolean;
  reasons: string[];
  customModules: string[];
  customViews: string[];
  hasIntl: boolean;
}

export interface DesktopManifestSummary {
  requires?: {
    nativeModules?: string[];
    optionalNativeModules?: string[];
    views?: Record<string, string>;
  };
  intl?: unknown;
}

export interface CustomViewCandidate {
  name: string;
  viewName?: string;
  files: readonly { path: string; text: string }[];
}

/** An app module folder (`native/<name>/`) as `appModules(root)` returns it. */
export interface DesktopAppModule {
  module?: string | null;
  kind?: string;
  files?: readonly { path: string }[];
}

/**
 * Inspect whether a desktop bundle requires compiling a custom GPUI host with Cargo.
 * General apps that only use built-in GPUI modules and have no custom Rust views or GPUI Intl
 * C++ extensions run on the prebuilt `bakenative-app` binary without `--bakenative` or Rust.
 *
 * A required module the prebuilt host lacks always needs a host build. An optional one needs it
 * only when its app folder has code the linker compiles into this target's host (`targetFiles`:
 * Swift on macOS, Rust on Windows); otherwise the host leaves it unregistered and the bundle
 * runs without it.
 */
export function inspectDesktopCustomRequirements({
  target,
  manifest,
  appModules = [],
  customViews = [],
}: {
  target: DesktopTarget;
  manifest?: DesktopManifestSummary | null;
  appModules?: readonly DesktopAppModule[];
  customViews?: readonly CustomViewCandidate[];
}): DesktopCustomRequirements {
  const required = new Set(manifest?.requires?.nativeModules ?? []);
  const linksDesktopCode = (modName: string) =>
    appModules.some(
      (m) =>
        m.kind !== 'view' &&
        m.module === modName &&
        targetFiles(m.files ?? [], target).length > 0,
    );
  const customModules = [...new Set([...required, ...(manifest?.requires?.optionalNativeModules ?? [])])]
    .filter((modName) => !GPUI_BUILTIN_MODULES.has(modName) && (required.has(modName) || linksDesktopCode(modName)))
    .sort();

  const usedViews = new Set(Object.keys(manifest?.requires?.views ?? {}));
  const customViewsFound: string[] = [];
  for (const view of customViews) {
    const hasRustDef = view.files.some(
      (f) => f.path.endsWith('.rs') && classify(f.path).role === 'impl' && desktopViewDefinition(f.text),
    );
    if (!hasRustDef) continue;
    // If manifest lists views, include only those used; if manifest omitted views, include any Rust desktop view.
    if (usedViews.size === 0 || usedViews.has(view.viewName ?? view.name) || usedViews.has(view.name)) {
      customViewsFound.push(view.viewName ?? view.name);
    }
  }
  customViewsFound.sort();

  const hasIntl = Boolean(manifest?.intl);
  const reasons: string[] = [];
  if (customModules.length) {
    reasons.push(`custom desktop native module(s): ${customModules.join(', ')}`);
  }
  if (customViewsFound.length) {
    reasons.push(`custom Rust desktop view(s): ${customViewsFound.join(', ')}`);
  }
  if (hasIntl) {
    reasons.push('FormatJS desktop Intl C++ extensions (`locales` with Intl APIs)');
  }

  return {
    needsSourceBuild: reasons.length > 0,
    reasons,
    customModules,
    customViews: customViewsFound,
    hasIntl,
  };
}

export interface PrebuiltDesktopHost {
  binary: string;
  /** Directory containing Windows runtime DLLs (hermesvm.dll, bakenative_hermes.dll, VC++ redist) when on Windows. */
  dllDir?: string;
  /** Toolchain package root directory when binary came from `@bake-native/toolchain-*`. */
  toolchainDir?: string;
  /** Source of the binary, for diagnostics. */
  source: 'explicit' | 'env' | 'toolchain' | 'checkout';
}

export interface ResolvePrebuiltDesktopHostInput {
  target: DesktopTarget;
  explicitHost?: string;
  env?: NodeJS.ProcessEnv;
  toolchainDir?: string | null;
  repoCheckout?: string | null;
  exists?: (p: string) => boolean;
  mtimeMs?: (p: string) => number;
}

const exeName = (target: DesktopTarget, base: string) => (target === 'windows' ? `${base}.exe` : base);

/**
 * Resolve a prebuilt `bakenative-app` executable without invoking Cargo:
 * 1. Explicit `--host` path
 * 2. `$BAKE_MAC_HOST` / `$BAKE_WINDOWS_HOST`
 * 3. Installed `@bake-native/toolchain-darwin-arm64` or `@bake-native/toolchain-win32-x64` package
 * 4. Inside a BakeNative source checkout: prebuilt `native/rust/target/release/bakenative-app[.exe]`
 *    or `examples/windows/dist/BakeNative/bakenative-app.exe`.
 */
export function resolvePrebuiltDesktopHost({
  target,
  explicitHost,
  env = process.env,
  toolchainDir,
  repoCheckout,
  exists = existsSync,
  mtimeMs = (p) => statSync(p).mtimeMs,
}: ResolvePrebuiltDesktopHostInput): PrebuiltDesktopHost | null {
  const binName = exeName(target, 'bakenative-app');

  const resolveDllDir = (binPath: string, pkgDir?: string | null): string | undefined => {
    if (target !== 'windows') return undefined;
    const binDir = dirname(binPath);
    const sourceArtifacts = env.BAKE_HERMES_ARTIFACTS ?? (repoCheckout ? join(repoCheckout, 'native/hermes/artifacts') : null);
    const candidates = [
      binDir,
      ...(pkgDir ? [join(pkgDir, 'bin')] : []),
      ...(sourceArtifacts ? [join(sourceArtifacts, 'windows/x64'), sourceArtifacts] : []),
    ];
    return candidates.find((dir) => WINDOWS_HERMES_DLLS.every((dll) => exists(join(dir, dll))));
  };

  if (explicitHost?.trim()) {
    const abs = resolve(explicitHost);
    if (!exists(abs)) {
      throw new Error(`--host: desktop host not found at ${abs}`);
    }
    return { binary: abs, dllDir: resolveDllDir(abs, toolchainDir), source: 'explicit' };
  }

  const envKey = target === 'mac' ? 'BAKE_MAC_HOST' : 'BAKE_WINDOWS_HOST';
  const envVal = env[envKey]?.trim();
  if (envVal) {
    const abs = resolve(envVal);
    if (!exists(abs)) {
      throw new Error(`${envKey}: desktop host not found at ${abs}`);
    }
    return { binary: abs, dllDir: resolveDllDir(abs, toolchainDir), source: 'env' };
  }

  // Inside a monorepo checkout, skip workspace staging directories under <repo>/packages/toolchain-*
  // so release staging never shadows local binaries; prefer freshly built checkout binaries first.
  const isWorkspaceStaging =
    Boolean(toolchainDir) &&
    Boolean(repoCheckout) &&
    resolve(toolchainDir!).toLowerCase().startsWith(join(resolve(repoCheckout!), 'packages').toLowerCase());

  if (repoCheckout) {
    const checkoutCandidates = (
      target === 'windows'
        ? [
            join(repoCheckout, 'examples/windows/dist/BakeNative/bakenative-app.exe'),
            join(repoCheckout, 'native/rust/target/release/bakenative-app.exe'),
          ]
        : [join(repoCheckout, 'native/rust/target/release/bakenative-app')]
    )
      .filter((p) => exists(p))
      .sort((a, b) => mtimeMs(b) - mtimeMs(a));
    if (checkoutCandidates.length) {
      const bin = checkoutCandidates[0];
      return {
        binary: bin,
        dllDir: resolveDllDir(bin, isWorkspaceStaging ? null : toolchainDir),
        source: 'checkout',
      };
    }
  }

  if (toolchainDir && !isWorkspaceStaging) {
    const bin = join(toolchainDir, 'bin', binName);
    if (exists(bin)) {
      return {
        binary: bin,
        dllDir: resolveDllDir(bin, toolchainDir),
        toolchainDir,
        source: 'toolchain',
      };
    }
  }

  return null;
}

export type DesktopBuildPlan =
  | {
      mode: 'prebuilt';
      host: PrebuiltDesktopHost;
    }
  | {
      mode: 'source';
      checkout: string;
      reason: string;
    };

export interface DecideDesktopBuildModeInput {
  target: DesktopTarget;
  bakenative?: string;
  hostDir: string;
  hostDirHasCargo: boolean;
  customRequirements: DesktopCustomRequirements;
  prebuiltHost: PrebuiltDesktopHost | null;
  repoCheckout: string | null;
  hasCheckoutCargo?: (dir: string) => boolean;
}

/**
 * Choose between prebuilt desktop packaging (1st-class default for npm users) and source Cargo build.
 * Fails closed with actionable diagnostics whenever the required host or checkout is missing.
 */
export function decideDesktopBuildMode({
  target,
  bakenative,
  hostDir,
  hostDirHasCargo,
  customRequirements,
  prebuiltHost,
  repoCheckout,
  hasCheckoutCargo = (dir) => existsSync(join(dir, 'native/rust/Cargo.toml')),
}: DecideDesktopBuildModeInput): DesktopBuildPlan {
  const osLabel = target === 'mac' ? 'macOS' : 'Windows';
  const toolchainKey = target === 'mac' ? 'darwin-arm64' : 'win32-x64';
  const toolchainPkg = COMPAT.toolchain[toolchainKey]?.package ?? `@bake-native/toolchain-${toolchainKey}`;
  const envVar = target === 'mac' ? 'BAKE_MAC_HOST' : 'BAKE_WINDOWS_HOST';

  if (bakenative !== undefined && !bakenative.trim()) {
    throw new Error('--bakenative must be a path to a BakeNative source checkout.');
  }

  const explicitCheckout = bakenative ? resolve(bakenative) : null;
  if (explicitCheckout) {
    if (!hasCheckoutCargo(explicitCheckout)) {
      throw new Error(`--bakenative ${explicitCheckout}: not a BakeNative checkout (missing native/rust/Cargo.toml).`);
    }
    if (!hostDirHasCargo) {
      throw new Error(
        `Missing the standalone GPUI host at ${hostDir}. Generate one with pnpm create bake-app --targets ${target}.`,
      );
    }
    return { mode: 'source', checkout: explicitCheckout, reason: '--bakenative was explicitly specified' };
  }

  // Custom Rust desktop modules, custom Rust views, or GPUI FormatJS Intl require Cargo compilation.
  if (customRequirements.needsSourceBuild) {
    const why = customRequirements.reasons.join('; ');
    if (repoCheckout && hasCheckoutCargo(repoCheckout) && hostDirHasCargo) {
      return { mode: 'source', checkout: repoCheckout, reason: why };
    }
    if (!hostDirHasCargo) {
      throw new Error(
        `${osLabel} packaging requires a Cargo host build because this app uses ${why}, ` +
          `but ${hostDir}/Cargo.toml is missing. Generate the host with \`pnpm create bake-app --targets ${target}\` ` +
          `and pass \`--bakenative <checkout>\`.`,
      );
    }
    throw new Error(
      `${osLabel} packaging requires compiling a custom GPUI host because this app uses ${why}. ` +
        `Pass \`--bakenative <checkout>\` pointing to a BakeNative source checkout with Rust and Hermes built, ` +
        `or remove those custom desktop native extensions to use the prebuilt ${toolchainPkg} host.`,
    );
  }

  // General app: prebuilt desktop host is the first-class path.
  if (prebuiltHost) {
    if (target === 'windows' && !prebuiltHost.dllDir) {
      throw new Error(
        `Prebuilt Windows host ${prebuiltHost.binary} is missing its Hermes DLLs (${WINDOWS_HERMES_DLLS.join(', ')}). ` +
          `Reinstall bake-native with optional dependencies (${toolchainPkg}) or set BAKE_HERMES_ARTIFACTS.`,
      );
    }
    return { mode: 'prebuilt', host: prebuiltHost };
  }

  // Inside a monorepo checkout without a prebuilt binary staged yet, fall back to Cargo if the host project exists.
  if (repoCheckout && hasCheckoutCargo(repoCheckout) && hostDirHasCargo) {
    return {
      mode: 'source',
      checkout: repoCheckout,
      reason: 'no prebuilt bakenative-app binary found in checkout; building from source',
    };
  }

  throw new Error(
    `Prebuilt ${osLabel} desktop host (bakenative-app) is not available: ${toolchainPkg}@${COMPAT['@bake-native/core']} ` +
      `is not installed (optional dependency). Reinstall bake-native with optional dependencies ` +
      `(\`npm install --include=optional\`), set ${envVar} to a compatible bakenative-app binary, ` +
      `or pass \`--bakenative <checkout>\` to build from source.`,
  );
}

/**
 * Parse a `THIRD_PARTY_NOTICES.txt` generated by `packages/cli/src/notices.ts` (`renderComponents`)
 * back into structured `NoticeComponent[]`, resolving `(The same text as ... above.)` references.
 */
export function parseNoticesText(text: string): NoticeComponent[] {
  const normalized = text.replace(/\r\n/g, '\n');
  const rule = '='.repeat(80);
  const blocks = normalized.split(`\n${rule}\n`);
  if (blocks.length < 2) return [];

  const components: NoticeComponent[] = [];
  const textByRef = new Map<string, string>();

  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i].trimEnd();
    const lines = block.split('\n');
    const labelLine = lines[0]?.trim();
    if (!labelLine) continue;

    let license: string | null = null;
    let url = '';
    let where: string[] = [];
    let cursor = 1;
    while (cursor < lines.length) {
      const line = lines[cursor];
      if (line.startsWith('License: ')) {
        license = line.slice('License: '.length).trim();
        if (license === 'null') license = null;
      } else if (line.startsWith('Source: ')) {
        url = line.slice('Source: '.length).trim();
      } else if (line.startsWith('In: ')) {
        where = line
          .slice('In: '.length)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      } else if (line.startsWith('--- ')) {
        break;
      }
      cursor++;
    }

    // Parse license text sections (`--- <title> ---`).
    const texts: { title: string; text: string }[] = [];
    while (cursor < lines.length) {
      const line = lines[cursor];
      const match = /^--- (.+) ---$/.exec(line);
      if (!match) {
        cursor++;
        continue;
      }
      const title = match[1];
      cursor++;
      const bodyLines: string[] = [];
      while (cursor < lines.length && !/^--- .+ ---$/.test(lines[cursor])) {
        bodyLines.push(lines[cursor]);
        cursor++;
      }
      let body = bodyLines.join('\n').trim();
      const refMatch = /^\(The same text as (.+) above\.\)$/.exec(body);
      if (refMatch) {
        body = textByRef.get(refMatch[1]) ?? body;
      } else if (body) {
        textByRef.set(`${title} of ${labelLine}`, body);
      }
      texts.push({ title, text: body });
    }

    // Split `<name> <version>` only when the trailing token looks like a version or commit hash.
    const verMatch = /^(.*?)\s+(\d+\.\d+[^\s]*|[0-9a-f]{7,40})$/.exec(labelLine);
    const name = verMatch ? verMatch[1] : labelLine;
    const version = verMatch ? verMatch[2] : null;
    components.push({ name, version, license, url, where, texts });
  }

  return components;
}

/**
 * Filter toolchain package notices to the components shipped inside a packaged desktop app
 * (`bakenative-app` + Windows Hermes/VC++ DLLs) and rewrite `where` to the packaged paths.
 */
export function selectDesktopRuntimeNotices(
  components: readonly NoticeComponent[],
  target: DesktopTarget,
  packagedWhere: string[],
  vcDlls: readonly string[] = [],
): NoticeComponent[] {
  const binNeedle = target === 'windows' ? 'bin/bakenative-app.exe' : 'bin/bakenative-app';
  const dllNeedles =
    target === 'windows'
      ? new Set([
          ...WINDOWS_HERMES_DLLS.map((d) => `bin/${d}`),
          ...vcDlls.map((d) => `bin/${d}`),
        ])
      : new Set<string>();

  const selected: NoticeComponent[] = [];
  for (const c of components) {
    const matchesApp = c.where.some(
      (w) =>
        w === binNeedle ||
        w.endsWith('/bakenative-app') ||
        w.endsWith('/bakenative-app.exe') ||
        dllNeedles.has(w) ||
        w.includes('bakenative-app'),
    );
    if (!matchesApp) continue;
    selected.push({ ...c, where: [...packagedWhere] });
  }
  return selected;
}

/**
 * Load third-party notices for a prebuilt desktop host from its toolchain package
 * (`THIRD_PARTY_NOTICES.json` or `THIRD_PARTY_NOTICES.txt`), returning `null` if unavailable.
 */
export function loadPrebuiltDesktopNotices({
  toolchainDir,
  target,
  packagedWhere,
  vcDlls = [],
}: {
  toolchainDir?: string;
  target: DesktopTarget;
  packagedWhere: string[];
  vcDlls?: readonly string[];
}): NoticeComponent[] | null {
  const dir = toolchainDir ?? installedToolchainDir();
  if (!dir) return null;

  const jsonPath = join(dir, NOTICES_JSON);
  if (existsSync(jsonPath)) {
    const selected = selectDesktopRuntimeNotices(readNoticesJson(jsonPath), target, packagedWhere, vcDlls);
    if (selected.length) return selected;
  }

  const txtPath = join(dir, NOTICES);
  if (existsSync(txtPath)) {
    const parsed = parseNoticesText(readFileSync(txtPath, 'utf8'));
    const selected = selectDesktopRuntimeNotices(parsed, target, packagedWhere, vcDlls);
    if (selected.length) return selected;
  }

  return null;
}

/** Check whether the current host's toolchain package declares a prebuilt `bakenative-app`. */
export function hostToolchainHasDesktopApp(key = `${process.platform}-${process.arch}`): boolean {
  return Boolean(toolchainFor(COMPAT, key)?.apps?.includes('bakenative-app'));
}
