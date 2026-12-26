import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { readNativeDeps } from '../deps/parse.ts';
import { unitPath } from '../deps/types.ts';
import { intlInstaller, intlSources } from '@bake-native/compiler';
import { readLock } from '../registry/lock.ts';
import { appModuleFiles, calledSpecs } from '../specs/emit.ts';
import type { ModuleSpec } from '../specs/types.ts';
import { appDirectoriesFile } from './app-directories.ts';
import { androidFiles } from './android.ts';
import { appleFiles } from './apple.ts';
import { greenfieldDesktopFiles } from './greenfield-desktop.ts';
import { greenfieldDesktopViewFiles } from './greenfield-desktop-views.ts';
import {
  ANDROID_MIN_SDK,
  FAMILY,
  listUnits,
  type AppModuleSource,
  type RegistrationOptions,
} from './types.ts';
import { appCustomViewUnits, appUnits, moduleUnits, targetNativeDeps } from './units.ts';
import { windowsFiles } from './windows.ts';

/** Where the registration keeps copies of the app's module sources (apple, android, windows). */
const APP_SOURCE_DIRS = [
  'gpui',
  'gpui-intl',
  'Sources/BakeNativeAppModules/App',
  'Sources/BakeNativeAppModules/CustomViews',
  'Sources/BakeAppIntl',
  'src/main/kotlin/app',
  'src/main/kotlin/app-custom-views',
  'src/main/kotlin/app-views',
  'app',
];

/**
 * The registration files for `names` on `target`: [{ path, text }], paths relative to the output
 * directory. `bakenative`: the BakeNative checkout (its Package.swift) relative to the output directory,
 * with forward slashes (apple and windows reference it by path).
 */
export function registrationFiles(
  target: string,
  names: readonly string[],
  {
    intl,
    intlLibrary,
    desktopHost,
    bakenative,
    prebuilt = false,
    views = [],
    customViews = [],
    minSdk = ANDROID_MIN_SDK,
    iosMinimumOSVersion,
    permissions,
    app = [],
    appModules,
    specs = new Map(),
    out,
    appId,
  }: RegistrationOptions = {},
): { path: string; text: string }[] {
  const own = new Set(app.map((m) => m.module));
  const units = moduleUnits(
    target,
    names.filter((n) => !own.has(n)),
  );
  const mods = appUnits(target, app);
  const customViewUnits = appCustomViewUnits(target, customViews);
  const family = FAMILY[target]!;
  if (family !== 'android' && !bakenative)
    throw new Error(`registration for ${target} needs the BakeNative checkout path (bakenative)`);
  // Native views (docs/design/native-views.md): [{ name, unit }] of the views the bundles use,
  // sorted; the build refused any the host family does not implement (view-<name>).
  const v = [...new Map(views.map((x) => [x.name, x])).values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  if (family === 'apple' && prebuilt) {
    const problems: string[] = [];
    if (intl) problems.push('FormatJS needs a BakeNative source checkout with JSI headers');
    if (units.length)
      problems.push(
        `the bundle uses ${listUnits(units)} without a copy in the app: add ${units.length === 1 ? 'it' : 'them'} with \`bake add ${units.map((u) => u.name.toLowerCase()).join(' ')}\``,
      );
    const sourceViews = v.filter(({ unit }) => !unit.app || unit.spec.commands.length);
    if (sourceViews.length)
      problems.push(
        `the bundle renders the native view${sourceViews.length === 1 ? '' : 's'} ${sourceViews.map((x) => x.name).join(', ')}, which needs the source checkout`,
      );
    if (problems.length)
      throw new Error(
        `the prebuilt Apple runtime has the ${target} host only (${target === 'ios' ? 'BakeNativeKit' : 'BakeNativeCore'}): ${problems.join('; ')}. Or build against a BakeNative source checkout: bake native link --target ${target} --bakenative <checkout>`,
      );
  }
  // The contracts (<Module>Spec) of every app module the registration names: the ones it copies
  // and the ones the bundles call (their implementation may be in the host project).
  const called = calledSpecs(specs, appModules);
  // Locked modules the generated code creates; any other app module is a parameter of root(...).
  const auto = mods.filter((m) => m.locked);
  const params = [
    ...new Map(
      [
        ...called,
        ...mods
          .filter((m) => !m.locked && !called.some((c) => c.spec.name === m.module))
          .map((m) => ({ spec: specs.get(m.module), optional: true })),
      ]
        .filter(
          (c): c is { spec: ModuleSpec; optional: boolean } =>
            Boolean(c.spec) && !auto.some((a) => a.module === c.spec!.name),
        )
        .map((c) => [c.spec.name, c] as const),
    ).values(),
  ].sort((a, b) => (a.spec.name < b.spec.name ? -1 : 1));
  const contracts = [
    ...new Map(
      [...auto.map((m) => specs.get(m.module)), ...params.map((c) => c.spec)]
        .filter((s): s is ModuleSpec => Boolean(s))
        .map((s) => [s.name, s] as const),
    ).values(),
  ];
  const ownFiles = appModuleFiles(family, target, params, contracts);
  if (desktopHost && (target === 'mac' || target === 'windows'))
    ownFiles.push(...greenfieldDesktopFiles(target, mods, specs, appId), ...greenfieldDesktopViewFiles(customViews));
  if (target === 'mac')
    ownFiles.push(
      ...appDirectoriesFile('mac', 'Sources/BakeNativeAppModules/App/AppDirectories.swift', mods, appId),
    );
  if (intl && (target === 'windows' || target === 'mac')) {
    ownFiles.push(
      { path: 'gpui-intl/install.cpp', text: intlInstaller(intl, { msvc: target === 'windows' }) },
      { path: 'gpui-intl/sources.txt', text: [intl.sdk, ...intlSources(intl), ''].join('\n') },
      {
        path: 'gpui-intl/FormatJS_NOTICES.html',
        text: readFileSync(join(intl.sdk, 'THIRD_PARTY_NOTICES.html'), 'utf8'),
      },
    );
  }
  // Native dependencies of the modules and views linked here, each once (conflicts throw).
  const deps = targetNativeDeps(target, [...mods, ...customViewUnits], v);
  const where = (abs: string): string => {
    if (!out)
      throw new Error(
        `registration for ${target}: native dependencies with local paths need the output directory (out)`,
      );
    return unitPath(out, abs);
  };
  if (family === 'apple')
    return [
      ...appleFiles(
        target,
        units,
        bakenative!,
        v,
        mods,
        auto,
        deps,
        where,
        prebuilt,
        iosMinimumOSVersion,
        permissions,
        customViewUnits,
        intl,
        out,
      ),
      ...ownFiles,
    ];
  if (family === 'android')
    return [
      ...androidFiles(
        target,
        units,
        v,
        minSdk,
        mods,
        auto,
        deps,
        where,
        permissions,
        customViewUnits,
        intl,
        intlLibrary,
      ),
      ...ownFiles,
    ];
  return [...windowsFiles(target, units, bakenative!, v, mods, auto, contracts, deps, where), ...ownFiles];
}

/**
 * The BakeNative checkout as the registration in `out` references it: relative, forward slashes.
 * Taken between the real paths (`out` is created): SwiftPM and Gradle resolve `..` from the
 * package's real directory, so a lexical path is wrong when either side sits under a symlink
 * (/var -> /private/var, a home directory linked to another volume).
 */
export function checkoutRelative(out: string, checkout: string): string {
  mkdirSync(out, { recursive: true });
  return (relative(realpathSync(out), realpathSync(checkout)) || '.').replaceAll('\\', '/');
}

/**
 * Writes `files` under `dir`, leaving a file whose content is already the same untouched (its
 * modification time too, so the host build does not redo it). Line endings do not count: a
 * committed registration checked out with CRLF (git core.autocrlf on Windows) is the same file,
 * and rewriting it with LF would show it as modified. Returns { written, unchanged }.
 */
export function writeRegistration(
  dir: string,
  files: readonly { path: string; text: string }[],
): { written: string[]; unchanged: string[] } {
  const written: string[] = [];
  const unchanged: string[] = [];
  for (const f of files) {
    const dest = join(dir, f.path);
    if (existsSync(dest) && readFileSync(dest, 'utf8').replaceAll('\r\n', '\n') === f.text) {
      unchanged.push(f.path);
      continue;
    }
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, f.text);
    written.push(f.path);
  }
  // Copies of app modules the bundles no longer use (or whose files went away) are removed: a
  // stale source would still compile into the host.
  const keep = new Set(files.map((f) => f.path));
  for (const path of ['src/main/cpp/intl.cpp', 'src/main/assets/FormatJS_NOTICES.html']) {
    if (!keep.has(path) && existsSync(join(dir, path))) {
      rmSync(join(dir, path));
      written.push(path);
    }
  }
  for (const prefix of APP_SOURCE_DIRS) {
    const base = join(dir, prefix);
    if (!existsSync(base)) continue;
    const stale = (d: string) => {
      for (const entry of readdirSync(d)) {
        const p = join(d, entry);
        const rel = relative(dir, p).replaceAll('\\', '/');
        if (statSync(p).isDirectory()) {
          stale(p);
          if (!readdirSync(p).length) rmSync(p, { recursive: true });
        } else if (!keep.has(rel)) {
          rmSync(p);
          written.push(rel);
        }
      }
    };
    stale(base);
    if (!readdirSync(base).length) rmSync(base, { recursive: true });
  }
  // Generated contracts of modules the bundles no longer call (<Name>Spec.swift / .kt,
  // <snake>_spec.rs) go too: a host that compiles code for a module when its contract is there
  // (examples/windows build.rs) would otherwise see a stale one.
  const isContract = (name: string): boolean => /Spec\.(swift|kt)$|_spec\.rs$/.test(name);
  const contractDirs = new Set(
    files
      .filter(
        (f) =>
          isContract(f.path.split('/').pop() ?? '') ||
          /(^|\/)(BakeNativeBundleModules\.(swift|kt)|bundle_modules\.rs)$/.test(f.path),
      )
      .map((f) => f.path.split('/').slice(0, -1).join('/')),
  );
  for (const d of contractDirs) {
    const abs = join(dir, d);
    if (!existsSync(abs)) continue;
    for (const entry of readdirSync(abs)) {
      const rel = d ? `${d}/${entry}` : entry;
      if (isContract(entry) && !keep.has(rel) && statSync(join(abs, entry)).isFile()) {
        rmSync(join(abs, entry));
        written.push(rel);
      }
    }
  }
  return { written, unchanged };
}

/** The native views of bundles (their manifest.json `requires.views` keys), as a sorted union. */
export function bundleViews(manifests: readonly { file?: string; manifest: any }[]): string[] {
  const out = new Set<string>();
  for (const { manifest } of manifests) for (const name of Object.keys(manifest?.requires?.views ?? {})) out.add(name);
  return [...out].sort();
}

/** The app's own modules the bundles call: { required, optional }, sorted unions. */
export function bundleAppModules(manifests: readonly { file?: string; manifest: any }[]): {
  required: string[];
  optional: string[];
} {
  const required = new Set<string>();
  const optional = new Set<string>();
  for (const { manifest } of manifests) {
    const { nativeModules = [], optionalNativeModules = [], runtimeCalls = {} } = manifest?.requires ?? {};
    for (const m of nativeModules) if (!Object.hasOwn(runtimeCalls, m)) required.add(m);
    for (const m of optionalNativeModules) if (!Object.hasOwn(runtimeCalls, m)) optional.add(m);
  }
  return { required: [...required].sort(), optional: [...optional].filter((m) => !required.has(m)).sort() };
}

/**
 * The first-party modules of bundles (their manifest.json `requires.modules`), as a sorted union.
 * Throws for a manifest written before `requires.modules` existed.
 */
export function bundleModules(manifests: readonly { file: string; manifest: any }[]): string[] {
  const out = new Set<string>();
  for (const { file, manifest } of manifests) {
    const m = manifest?.requires?.modules;
    if (!Array.isArray(m))
      throw new Error(`${file} has no requires.modules (built by an older bake): rebuild the bundle`);
    for (const name of m) out.add(name);
  }
  return [...out].sort();
}

/**
 * The app modules for the registration (appModules, those the bundles use):
 * [{ name, module, locked, files: [{ path, text }], deps }]; `locked`: in bake-modules.json;
 * `deps`: its native dependencies or null. `target`: only its host family's dependency paths must exist.
 */
export function appModuleSources(
  modules: readonly { name: string; module: string; dir: string; files: readonly { path: string }[] }[],
  root?: string,
  target?: string,
): AppModuleSource[] {
  let locked: Record<string, any> = {};
  try {
    locked = root ? readLock(root).modules : {};
  } catch {}
  return modules.map((m) => ({
    name: m.name,
    module: m.module,
    locked: m.name in locked,
    files: m.files.map((f) => ({ path: f.path, text: readFileSync(join(m.dir, f.path), 'utf8') })),
    // Its native dependencies: <Module>.native.json next to the spec.
    deps: readNativeDeps(root ?? join(m.dir, '..', '..'), join(m.dir, `${m.module}.native.ts`), {
      family: target ? FAMILY[target] : null,
    }),
  }));
}
