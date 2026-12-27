// Desktop host selection (prebuilt vs source Cargo build) and toolchain runtime notices.
// Pure decision logic separated from filesystem/process I/O so every rule is unit-testable.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { COMPAT, toolchainDir as installedToolchainDir, toolchainFor } from './compat.js';
import { NOTICES, NOTICES_JSON, readNoticesJson, type NoticeComponent } from './notices.ts';
import { classify, desktopViewDefinition, targetFiles } from '@bake-native/codegen';

export type DesktopTarget = 'mac' | 'windows';

/** Methods built directly into the prebuilt GPUI desktop host (`bakenative-app`, `host/runtime.rs`). */
export const GPUI_BUILTIN_METHODS: Readonly<Record<string, ReadonlySet<string>>> = {
  Platform: new Set(['info', 'getOS']),
  Clipboard: new Set(['writeText', 'readText', 'setString', 'getString']),
  Linking: new Set([
    'canOpenURL',
    'getInitialURL',
    'getInitialURLSync',
    'openNotificationSettings',
    'openSettings',
    'openURL',
  ]),
  Share: new Set(['share']),
  BakeDialogs: new Set(['alert', 'confirm', 'prompt', 'showAlert', 'canPresentAlert', 'dismissAlert', 'pickImages']),
  HttpStream: new Set(['open', 'abort']),
  Storage: new Set(['set', 'setItem', 'get', 'getItem', 'keys']),
};

/**
 * The host does all that this module of the app does, so the app's copy, such as `native/clipboard`, stays out.
 * Not so for `Linking`: the copy opens links that the host refuses, and on Windows it knows the launch URL.
 */
export function hostHasModule(spec: { name: string; members: readonly { name: string }[] }): boolean {
  if (spec.name === 'Linking') return false;
  const methods = GPUI_BUILTIN_METHODS[spec.name];
  return !!methods && spec.members.every((member) => methods.has(member.name));
}

/** Modules built directly into the prebuilt GPUI desktop host (`bakenative-app`, `host/runtime.rs`). */
export const GPUI_BUILTIN_MODULES = new Set(Object.keys(GPUI_BUILTIN_METHODS));

/** Windows DLLs loaded by `bakenative-app.exe` and shipped in `@bake-native/toolchain-win32-x64/bin`. */
export const WINDOWS_HERMES_DLLS = ['bakenative_hermes.dll', 'hermesvm.dll'] as const;
export const WINDOWS_VC_DLLS = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'] as const;

export interface DesktopCustomRequirements {
  needsSourceBuild: boolean;
  reasons: string[];
  /** All non-builtin modules referenced by the bundle (plugin-backed + unimplemented). */
  customModules: string[];
  /** Custom/registry modules with local desktop implementations compiled as dynamic plugins (no `--bakenative`). */
  pluginModules: string[];
  /** Required non-builtin modules without a standalone desktop plugin implementation (missing or unsupported). */
  unimplementedModules: string[];
  /** Subset of `unimplementedModules` with no local desktop implementation in `native/` at all. */
  missingPluginModules?: string[];
  customViews: string[];
  hasIntl: boolean;
  /** True when FormatJS desktop Intl can be compiled as a dynamic shared library for prebuilt `bakenative-app`. */
  dynamicIntl: boolean;
}

export interface DesktopManifestSummary {
  requires?: {
    nativeModules?: string[];
    optionalNativeModules?: string[];
    native?: Record<string, string>;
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
 * Inspect whether a desktop bundle requires compiling a custom GPUI host with Cargo, or can run
 * on the prebuilt `bakenative-app` binary (optionally paired with dynamically loaded native
 * module / Intl plugins compiled without `--bakenative`, Cargo host rebuilds, or Hermes builds).
 *
 * A required module the prebuilt host lacks needs a local desktop plugin or a host build. An
 * optional module needs a plugin (or host build if incompatible with standalone plugins) only
 * when its app folder has code compiled for this target (`targetFiles`: Swift on macOS, Rust on
 * Windows); otherwise the host leaves it unregistered and the bundle runs without it.
 */
export function inspectDesktopCustomRequirements({
  target,
  manifest,
  appModules = [],
  availablePluginModules,
  unsupportedPluginModules = [],
  customViews = [],
  supportsDynamicIntl = false,
}: {
  target: DesktopTarget;
  manifest?: DesktopManifestSummary | null;
  appModules?: readonly DesktopAppModule[];
  /** Module names that have desktop implementations in `native/` ready for dynamic plugin compilation. */
  availablePluginModules?: readonly string[];
  /** Modules that have desktop implementations in `native/` but cannot compile as standalone plugins (with reasons). */
  unsupportedPluginModules?: readonly { module: string; reason: string }[];
  customViews?: readonly CustomViewCandidate[];
  /** True when dynamic FormatJS desktop Intl library compilation is available for this host. */
  supportsDynamicIntl?: boolean;
}): DesktopCustomRequirements {
  const requiredModules = new Set<string>(manifest?.requires?.nativeModules ?? []);
  const optionalModules = new Set<string>(manifest?.requires?.optionalNativeModules ?? []);
  const availablePlugins = new Set<string>(availablePluginModules ?? []);
  const unsupportedByModule = new Map(unsupportedPluginModules.map((u) => [u.module, u.reason]));

  const customModules: string[] = [];
  const pluginModules: string[] = [];
  const unimplementedModules: string[] = [];

  const linksDesktopCode = (modName: string) =>
    appModules.some((m) => m.kind !== 'view' && m.module === modName && targetFiles(m.files ?? [], target).length > 0);
  // A member of a built-in module that this host lacks: only the app's own copy could answer the call.
  const beyondHost = new Set(
    Object.keys(manifest?.requires?.native ?? {}).flatMap((key) => {
      const [modName, member] = key.split('.', 2) as [string, string];
      return member && GPUI_BUILTIN_METHODS[modName]?.has(member) === false ? [modName] : [];
    }),
  );
  // Every module of the app is in the host, called or not: an update could not bring one later.
  const linked = new Set<string>([
    ...requiredModules,
    ...optionalModules,
    ...availablePlugins,
    ...unsupportedByModule.keys(),
    ...beyondHost,
  ]);

  for (const modName of [...linked].sort()) {
    // Every host has the built-in modules. An app's copy that does more (`hostHasModule`) goes in and wins.
    if (GPUI_BUILTIN_MODULES.has(modName) && !availablePlugins.has(modName) && !beyondHost.has(modName)) continue;
    const isRequired = requiredModules.has(modName) || beyondHost.has(modName);
    const hasPlugin = availablePlugins.has(modName);
    if (hasPlugin) {
      customModules.push(modName);
      pluginModules.push(modName);
    } else if (isRequired) {
      customModules.push(modName);
      unimplementedModules.push(modName);
    } else if (unsupportedByModule.has(modName)) {
      customModules.push(modName);
      unimplementedModules.push(modName);
    } else if (availablePluginModules === undefined && linksDesktopCode(modName)) {
      // Backwards-compatible fallback when caller did not pre-resolve target plugin sources.
      customModules.push(modName);
      unimplementedModules.push(modName);
    }
  }

  const customViewsFound: string[] = [];
  for (const view of customViews) {
    const hasRustDef = view.files.some(
      (f) => f.path.endsWith('.rs') && classify(f.path).role === 'impl' && desktopViewDefinition(f.text),
    );
    if (hasRustDef) customViewsFound.push(view.viewName ?? view.name);
  }
  customViewsFound.sort();

  const unsupportedUsed = unimplementedModules.filter((m) => unsupportedByModule.has(m));
  const missingPluginModules = unimplementedModules.filter((m) => !unsupportedByModule.has(m));
  const hasIntl = Boolean(manifest?.intl);
  const dynamicIntl = hasIntl && Boolean(supportsDynamicIntl);
  const reasons: string[] = [];
  if (unsupportedUsed.length) {
    reasons.push(
      `desktop native module(s) incompatible with standalone plugins: ${unsupportedUsed.map((m) => `${m} (${unsupportedByModule.get(m)})`).join(', ')}`,
    );
  }
  if (missingPluginModules.length) {
    reasons.push(
      `custom desktop native module(s) without a local desktop plugin implementation: ${missingPluginModules.join(', ')}`,
    );
  }
  if (customViewsFound.length) {
    reasons.push(`custom Rust desktop view(s): ${customViewsFound.join(', ')}`);
  }
  if (hasIntl && !dynamicIntl) {
    reasons.push('FormatJS desktop Intl C++ extensions (`locales` with Intl APIs)');
  }

  return {
    needsSourceBuild: reasons.length > 0,
    reasons,
    customModules,
    pluginModules,
    unimplementedModules,
    missingPluginModules,
    customViews: customViewsFound,
    hasIntl,
    dynamicIntl,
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
    const sourceArtifacts =
      env.BAKE_HERMES_ARTIFACTS ?? (repoCheckout ? join(repoCheckout, 'native/hermes/artifacts') : null);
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
    resolve(toolchainDir!)
      .toLowerCase()
      .startsWith(join(resolve(repoCheckout!), 'packages').toLowerCase());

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
      pluginModules: string[];
      dynamicIntl: boolean;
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

  // Custom Rust desktop views, or modules without a local desktop plugin implementation, require Cargo.
  if (customRequirements.needsSourceBuild) {
    const why = customRequirements.reasons.join('; ');
    if (repoCheckout && hasCheckoutCargo(repoCheckout) && hostDirHasCargo) {
      return { mode: 'source', checkout: repoCheckout, reason: why };
    }
    const hasMissingLocalImpl =
      (customRequirements.missingPluginModules ?? customRequirements.unimplementedModules).length > 0;
    const pluginHint = hasMissingLocalImpl
      ? ` Add a ${osLabel} implementation in \`native/<name>/\` (or run \`bake add <name>\`) to load it dynamically on the prebuilt host without \`--bakenative\`, or`
      : '';
    if (!hostDirHasCargo) {
      throw new Error(
        `${osLabel} packaging requires a Cargo host build because this app has ${why}, ` +
          `but ${hostDir}/Cargo.toml is missing.${pluginHint} generate the host with \`pnpm create bake-app --targets ${target}\` ` +
          `and pass \`--bakenative <checkout>\`.`,
      );
    }
    throw new Error(
      `${osLabel} packaging requires compiling a custom GPUI host because this app has ${why}.${pluginHint} ` +
        `pass \`--bakenative <checkout>\` pointing to a BakeNative source checkout with Rust and Hermes built, ` +
        `or remove those custom desktop native extensions to use the prebuilt ${toolchainPkg} host.`,
    );
  }

  // General app (including apps with local custom/registry desktop native modules): prebuilt host + dynamic plugins.
  if (prebuiltHost) {
    if (target === 'windows' && !prebuiltHost.dllDir) {
      throw new Error(
        `Prebuilt Windows host ${prebuiltHost.binary} is missing its Hermes DLLs (${WINDOWS_HERMES_DLLS.join(', ')}). ` +
          `Reinstall bake-native with optional dependencies (${toolchainPkg}) or set BAKE_HERMES_ARTIFACTS.`,
      );
    }
    return {
      mode: 'prebuilt',
      host: prebuiltHost,
      pluginModules: customRequirements.pluginModules,
      dynamicIntl: customRequirements.dynamicIntl,
    };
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
    let source: string | undefined;
    let where: string[] = [];
    let cursor = 1;
    while (cursor < lines.length) {
      const line = lines[cursor];
      if (line.startsWith('License: ')) {
        license = line.slice('License: '.length).trim();
        if (license === 'null') license = null;
      } else if (line.startsWith('Source: ')) {
        url = line.slice('Source: '.length).trim();
      } else if (line.startsWith('Source code: ')) {
        source = line.slice('Source code: '.length).trim();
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
    components.push({ name, version, license, url, ...(source && { source }), where, texts });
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
      ? new Set([...WINDOWS_HERMES_DLLS.map((d) => `bin/${d}`), ...vcDlls.map((d) => `bin/${d}`)])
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
