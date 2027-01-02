import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { checkUses, type IntlLink } from '@bake-native/compiler';
import {
  ANDROID_MIN_SDK,
  DEPS_RULE,
  FAMILY,
  NativeDepsError,
  appModuleSources,
  appModuleSpecs,
  appViewModules,
  appViewUnit,
  calledSpecs,
  checkoutRelative,
  greenfieldHost,
  greenfieldModuleFiles,
  installedViews,
  readViewSpec,
  registrationFiles,
  specsSchema,
  writeRegistration,
  type ResolvedPermissions,
} from '@bake-native/codegen';
import type { GreenfieldAppleDeps } from './ios-greenfield-deps.ts';
import { desktopAppId, type AppIds } from './app-id.ts';
import { materializeAppleRuntime } from './apple-runtime.ts';
import { intlLibraryFiles } from './intl-library-files.ts';
import { repo } from './toolchain.js';
import { namesIn, throwErrors } from './build-checks.ts';
import { appViews } from './build-plugins.ts';

/**
 * Targets `bake package` produces (`ios` XCFramework and `android` feature AAR). Each Android AAR
 * passes through checkAar (src/aar-check.ts, `bake package check`) before it is written.
 */
export const PACKAGED_TARGETS = ['ios', 'android'];
/** The BakeNative checkout (its Package.swift) when this bake runs from one, else null. */
export function bakeNativeCheckout(): string | null {
  return existsSync(join(repo, 'Package.swift')) ? repo : null;
}

/**
 * <root>/.bake/native/<target>: the registration of the app's native modules and views (unchanged
 * files are not rewritten). Null for Apple and Windows outside an BakeNative checkout: run
 * `bake native link --bakenative <path>` there.
 */
/** Runs `fn`, reporting a NativeDepsError as the build's fail-closed findings (native-deps). */
export function withDepsFindings<T>(target: string, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof NativeDepsError)
      throwErrors(
        e.findings.map((f: any) => ({ ...f, column: 1, id: DEPS_RULE })),
        target,
      );
    throw e;
  }
}

export function linkModules(
  root: string,
  target: string,
  names: string[],
  views: any[] = [],
  androidMinSdk = ANDROID_MIN_SDK,
  own: any[] = [],
  appModules: { required: string[]; optional: string[] } = { required: [], optional: [] },
  pending?: (() => void)[],
  iosMinimumOSVersion?: string,
  permissions?: ResolvedPermissions,
  intl?: IntlLink,
  appIds?: AppIds,
) {
  const dir = join(root, '.bake/native', target);
  const specs = appModuleSpecs(root);
  calledSpecs(specs, appModules);
  const bakenative = bakeNativeCheckout();
  const app = appModuleSources(own, root, target);
  const customViews = appModuleSources(appViewModules(root), root, target);
  const host = greenfieldHost(root, target);
  let appleDeps: GreenfieldAppleDeps | null = null;
  if (host === 'mobile' || host === 'prebuilt-ios') {
    const registry = greenfieldModuleFiles(target, app, specs, customViews);
    // The staged settings need this build's dependencies while disk still holds the last release.
    if (target === 'ios') {
      const manifest = registry.find((file) => file.path === 'deps.json');
      if (!manifest) throw new Error('Missing generated iOS dependency manifest');
      appleDeps = JSON.parse(manifest.text);
    }
    const write = () => {
      if (host === 'prebuilt-ios' && process.platform === 'darwin') materializeAppleRuntime(root);
      writeRegistration(join(dir, 'greenfield'), registry);
    };
    if (pending) pending.push(write);
    else write();
  }
  if (!bakenative && (FAMILY as Record<string, string>)[target] !== 'android') return { registration: null, appleDeps };
  const files = registrationFiles(target, {
    desktopHost: host === 'desktop',
    intl,
    intlLibrary: intlLibraryFiles,
    bakenative: bakenative ? checkoutRelative(dir, bakenative) : undefined,
    views: views as any,
    customViews,
    minSdk: androidMinSdk,
    iosMinimumOSVersion,
    permissions,
    app,
    appModules,
    specs,
    out: dir,
    appId: target === 'mac' || target === 'windows' ? desktopAppId(target, appIds, root) : undefined,
  });
  const result: Record<string, any> = {
    dir,
    modules: names,
    appModules: own.map((m) => m.module),
    views: views.map((v) => v.name),
  };
  const write = () => Object.assign(result, writeRegistration(dir, files));
  if (pending) pending.push(write);
  else write();
  return { registration: result, appleDeps };
}

/** The names of the app's own views in a binary for `target`, rendered or not. */
export function ownViewNames(root: string, catalog: ReturnType<typeof appViews>, target: string): string[] {
  return installedViews(root, catalog, target)
    .filter((v) => v.source === 'app')
    .map((v) => v.name);
}

/**
 * The views in a binary for `target`, rendered or not, the host's and the app's own: { name: signature }.
 * No desktop host registers the app's `native/views`, so none is promised there.
 */
export function linkedViewSignatures(root: string, target: string): Record<string, string> {
  const views = installedViews(root, appViews(root), target).filter((v) => v.source !== 'app' || target !== 'mac');
  return Object.fromEntries(views.map((v) => [v.name, v.signature]));
}

/** Every view in a binary for `target`, as its package manifest lists them. */
export const binaryViews = (root: string, target: string) => ({
  linkedViews: linkedViewSignatures(root, target),
  registryViews: registryViewNames(root, target),
});

/** A view with the `@permission` names of its spec. `label` is how a message names it. */
export interface ViewPermissions {
  name: string;
  label: string;
  permissions: string[];
}

/** Registry views that every iOS and Android host has built in. */
export const BUILT_IN_VIEWS = ['CameraView', 'WebView'];

/** The views of `native/<name>` that a binary for `target` has. The ones its host brings are in `requires`. */
export function registryViewNames(root: string, target: string): string[] {
  const builtIn = target === 'ios' || target === 'android' ? BUILT_IN_VIEWS : [];
  return [...new Set([...builtIn, ...viewModulePermissions(root, target).map(({ name }) => name)])].sort();
}

/** The registry views the app has on `target` (`kind: 'view'`), with the `@permission` names of their specs. */
export function viewModulePermissions(root: string, target: string): ViewPermissions[] {
  return appViewModules(root).flatMap((m) => {
    const spec = m.files.find((f) => f.role === 'spec');
    if (!spec || !m.platforms.includes(target)) return [];
    const { name, permissions } = readViewSpec(
      readFileSync(join(m.dir, spec.path), 'utf8'),
      `native/${m.name}/${spec.path}`,
    );
    return [{ name, label: `the view ${name}`, permissions }];
  });
}

/** The build units of the app's own views on `target`, rendered or not: [{ name, signature, permissions, unit }]. */
export function viewUnits(root: string, catalog: any[], rendered: string[], target: string) {
  return installedViews(root, catalog, target, rendered)
    .map((entry) => ({
      name: entry.name as string,
      signature: entry.signature,
      permissions: (entry.spec?.permissions ?? []) as string[],
      unit: appViewUnit(root, entry, target),
    }))
    .filter((v) => v.unit);
}

/** The app's own source files in the bundle (from its source map), sorted. */
export function appSources(chunks: any[], root: string): string[] {
  const nameOf = namesIn(root);
  const files = new Set<string>();
  for (const chunk of chunks) {
    for (const source of chunk.map?.sources ?? []) {
      const abs = resolve(root, 'dist', source);
      // Inside the app, outside node_modules: by path segments, so Windows paths (backslashes,
      // where `root + '/'` never matched and the app's native calls went unrecorded) count too.
      const rel = nameOf(abs);
      const parts = rel.split('/');
      if (rel && parts[0] !== '..' && !isAbsolute(rel) && !parts.includes('node_modules') && existsSync(abs))
        files.add(abs);
    }
  }
  return [...files].sort();
}

/** The packaged app's member signatures, from the same live calls as target support. */
export function packageNative(pkg: any, uses: any[], target: string) {
  const { errors, native } = checkUses(uses, {
    schema: pkg.schema,
    requires: pkg.requires,
    packageName: pkg.name,
    owned: (pkg.specs ?? []).map((s: any) => s.name),
  });
  throwErrors(
    errors.map((e: any) => ({ ...e, column: 1, id: 'native-module' })),
    target,
  );
  return native;
}

/**
 * Per-member spec signatures (`requires.native`) for the app's own modules in `native/<name>/`
 * (including registry modules with first-party names such as Clipboard, Linking, Share, Haptics).
 * Only calls to modules with a spec in `native/` (or dynamic `native[expr]`) are checked here;
 * host-injected modules without a local spec stay unchecked as before.
 */
export function appNative(specs: Map<string, any>, uses: any[], target: string): Record<string, string> | undefined {
  if (!specs.size) return undefined;
  const relevant = uses.filter((u: any) => u.module === null || specs.has(u.module));
  if (!relevant.length) return undefined;
  const { errors, native } = checkUses(relevant, {
    schema: specsSchema([...specs.values()]),
    packageName: 'this app',
    owned: specs.keys(),
  });
  throwErrors(
    errors.map((e: any) => ({ ...e, column: 1, id: 'native-module' })),
    target,
  );
  return Object.keys(native).length ? native : undefined;
}
