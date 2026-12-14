// First-party module registration: from the first-party modules an app's bundles use
// (manifest.json `requires.modules`, written by `bake build`) to the code that registers them on
// each host, so an app links only the modules it uses.
//
//   ios / mac   a local SwiftPM package, product BakeNativeAppModules: depends on the module products
//               (BakeNativeModuleShare, ...) and defines `BakeNativeAppModules`, a plain enum (no
//               Objective-C) with an entry per module, and a public BakeNativeBundleModules whose
//               `root()` is the registry a screen takes (`modules: BakeNativeBundleModules.root()`);
//               BakeNativeBundleModules.swift (below) shadows it in the app target, its `root(...)`
//               taking the app's own modules
//   android     a Gradle library module (com.bakenative.generated): depends on the module projects
//               (:modules-share, ...) and defines the `BakeNativeAppModules` object BakeNativeView looks up
//   windows     a crate, bakenative-app-modules: turns on the bake-host-windows features of the
//               modules (module-linking, ...); the host's builtins() registers what is compiled in
//
// Native views the bundles render (manifest.json `requires.views`) are registered next to the
// modules: BakeNativeAppViews (Swift: a plain enum, no Objective-C; Kotlin: an object; the crate:
// VIEWS and the views' features), with each view's build unit (docs/design/native-views.md).
//
// The app's own modules the bundles call (manifest.json `requires.nativeModules` and
// `requires.optionalNativeModules`) get a registration too: BakeNativeBundleModules.swift, a file for
// the app target (it names the app's own module classes, `<Name>Module`), with one entry per
// module created from the root's context (docs/design/native-module-registry.md). Nobody writes a
// registration table by hand; the host only supplies context values. (Android / Windows: next.)
//
// The native dependencies of the app's modules and views (`<Name>.native.json`, src/native-deps.ts)
// go into these units only, for the modules and views the bundles use: Swift packages, binary
// targets and system frameworks in Package.swift, Maven artifacts, jniLibs and Kotlin source
// folders in build.gradle.kts, crates in Cargo.toml.
//
// The module catalog is native-support.json `modules` (`native`, `targets`, `build`). Output is a
// pure function of (target, module names, bakenative path, out): sorted, no absolute paths, no dates, and
// `writeRegistration` leaves a file untouched when its content is the same (no rebuild).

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
import { basename, dirname, join, relative } from 'node:path';
import { customViewTypeId } from '@bake-native/core';
import { SYSTEM_MODULES } from '@bake-native/compiler';
import { iosIntlArchive, intlSources, type IntlLink } from '@bake-native/compiler';
import { intlInstaller } from '@bake-native/compiler';
import { greenfieldDesktopFiles } from './greenfield-desktop.ts';
import { greenfieldDesktopViewFiles } from './greenfield-desktop-views.ts';
import { appModuleFiles, calledSpecs, specSnake, swiftBakeNativeImports, type ModuleSpec } from './native-specs.ts';
import { readViewSpec, viewFiles } from './native-views.ts';
import { stripComments } from './native-impl-check.ts';
import { readLock } from './registry.ts';
import { mergeNativeDeps, nativeDepLibraries, readNativeDeps, unitPath } from './native-deps.ts';
import {
  renderAndroidPermissionsManifest,
  renderIosInfoPlistFragment,
  type ResolvedPermissions,
} from './permissions.ts';

/** The Android host's own minSdk: an app's when bake.config.ts has no android.minSdk. */
export const ANDROID_MIN_SDK = 29;

/** The host family of each native target (one build unit per family). */
export const FAMILY: Record<string, string> = { ios: 'apple', mac: 'apple', android: 'android', windows: 'windows' };

export interface FirstPartyModule {
  name: string;
  spec: string;
  targets: string[];
  build: Record<string, any>;
}

export interface ModuleUnit {
  name: string;
  unit: any;
}

export interface RegistrationView {
  name: string;
  unit: any;
  signature?: string;
}

export interface AppModuleSource {
  name: string;
  module: string;
  locked?: boolean;
  files: { path: string; text: string }[];
  deps?: any;
}

export interface AppModuleUnit {
  name: string;
  module: string;
  locked: boolean;
  files: { path: string; text: string }[];
  deps: any;
  class?: string;
  context?: boolean;
  rust?: string;
}

export interface RegistrationOptions {
  desktopHost?: boolean;
  intl?: IntlLink;
  bakenative?: string;
  prebuilt?: boolean;
  views?: RegistrationView[];
  /** Registry custom views (`kind: 'view'`, Signal Engine `BakeNativeCustomViewRegistry`). */
  customViews?: AppModuleSource[];
  minSdk?: number;
  iosMinimumOSVersion?: string;
  permissions?: ResolvedPermissions;
  app?: AppModuleSource[];
  appModules?: { required?: string[]; optional?: string[] };
  specs?: Map<string, ModuleSpec>;
  out?: string;
}

/** The first-party modules: { name, spec, targets, build } by module name. */
export const FIRST_PARTY: Record<string, FirstPartyModule> = Object.fromEntries(
  Object.entries<any>(SYSTEM_MODULES).map(([spec, m]) => [
    m.native,
    { name: m.native, spec, targets: m.targets ?? [], build: m.build ?? {} },
  ]),
);

/**
 * The build units of `names` on `target`, sorted by module name. Throws (naming each) for a name
 * that is not a first-party module or that has no build unit on the target.
 */
export function moduleUnits(target: string, names: readonly string[]): ModuleUnit[] {
  const family = FAMILY[target];
  if (!family)
    throw new Error(`no first-party module registration for target ${target} (${Object.keys(FAMILY).join(', ')})`);
  const sorted = [...new Set(names)].sort();
  const problems: string[] = [];
  const units: ModuleUnit[] = [];
  for (const name of sorted) {
    const m = FIRST_PARTY[name];
    if (!m) {
      problems.push(`${name} is not a first-party module (${Object.keys(FIRST_PARTY).join(', ')})`);
      continue;
    }
    const unit = m.build[family];
    if (!unit || !m.targets.includes(target)) {
      problems.push(`${name}: the ${target} host does not implement it`);
      continue;
    }
    units.push({ name, unit });
  }
  if (problems.length) throw new Error(`first-party modules for ${target}: ${problems.join('; ')}`);
  return units;
}

const list = (units: readonly { name: string }[]): string => units.map((u) => u.name).join(', ') || 'none';
const header = (c: string, target: string, units: readonly { name: string }[]): string =>
  `${c} Generated by \`bake native link\` from the first-party modules the app's ${target} bundles use\n` +
  `${c} (manifest.json requires.modules): ${list(units)}. Do not edit; rebuild the app instead.\n`;

/**
 * The registration files for `names` on `target`: [{ path, text }], paths relative to the output
 * directory. `bakenative`: the BakeNative checkout (its Package.swift) relative to the output directory,
 * with forward slashes (apple and windows reference it by path).
 */
/**
 * `app`: the app's own modules the bundles use that have source in native/<name> (from `bake add`
 * or written by the app; src/registry.ts appModules): [{ name, module, locked, files: [{ path,
 * text }] }]. Their sources for this target are copied into the registration on every build; a
 * locked (registry) module is created by the generated code, a first-party name the app has its
 * own module for is the app's. `appModules`: the app modules the bundles call (requires.native-
 * Modules / optionalNativeModules); with `specs` (module name -> parsed spec, every native/<name>)
 * they give the generated contracts and BakeNativeBundleModules.root(...)
 * (docs/design/native-module-specs.md).
 * `prebuilt` (ios, mac): `bakenative` is the prebuilt runtime an npm install brings
 * (src/apple-runtime.ts), a Swift package with the host products only (BakeNativeKit, BakeNativeAppKit).
 * A bundle that needs more of the BakeNative package (a first-party module the app has no copy of,
 * a built-in view or a view with commands) is refused with what to do.
 * `out`: the directory the files go to; the native dependencies' local paths (binary targets,
 * jniLibs, source folders, path crates) are written relative to it.
 */
export function registrationFiles(
  target: string,
  names: readonly string[],
  {
    intl,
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
  }: RegistrationOptions = {},
): { path: string; text: string }[] {
  const own = new Set(app.map((m) => m.module));
  const units = moduleUnits(
    target,
    names.filter((n) => !own.has(n)),
  );
  const mods = appUnits(target, app);
  const customViewUnits = appCustomViewUnits(target, customViews);
  const family = FAMILY[target];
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
        `the bundle uses ${list(units)} without a copy in the app: add ${units.length === 1 ? 'it' : 'them'} with \`bake add ${units.map((u) => u.name.toLowerCase()).join(' ')}\``,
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
    ownFiles.push(...greenfieldDesktopFiles(target, mods, specs), ...greenfieldDesktopViewFiles(customViews));
  if (intl && (target === 'windows' || target === 'mac')) {
    ownFiles.push(
      { path: 'gpui-intl/install.cpp', text: intlInstaller(intl, target === 'windows') },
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
      ...androidFiles(target, units, v, minSdk, mods, auto, deps, where, permissions, customViewUnits, intl),
      ...ownFiles,
    ];
  return [...windowsFiles(target, units, bakenative!, v, mods, auto, contracts, deps, where), ...ownFiles];
}

/**
 * The native dependencies (src/native-deps.ts) of the app modules with an implementation on
 * `target` and of the app views linked there, merged for its host family: { modules, all,
 * libraries }. `modules`: the modules' only (the BakeNativeAppModules target); `all`: with the
 * views' (a package declares each once); `libraries`: the third-party ones, for the notices.
 * Two that declare one library differently throw a NativeDepsError.
 */
export function targetNativeDeps(
  target: string,
  app: readonly AppModuleSource[],
  views: readonly RegistrationView[] = [],
): { modules: Record<string, any>; all: Record<string, any>; libraries: any[] } {
  const family = FAMILY[target];
  const modDeps = app.filter((m) => m.deps && targetFiles(m.files, target).length).map((m) => m.deps);
  const viewDeps = family === 'windows' ? [] : views.filter((v) => v.unit?.app && v.unit.deps).map((v) => v.unit.deps);
  const all = mergeNativeDeps([...modDeps, ...viewDeps], family);
  // Shaped as one manifest (`{ apple: ... }`), like a view's own dependencies.
  return {
    modules: { [family]: mergeNativeDeps(modDeps, family) },
    all: { [family]: all },
    libraries: nativeDepLibraries(all, family),
  };
}

/** The implementation files of `file` names on `target` (not tests). */
const LANG: Record<string, (p: string) => boolean> = {
  ios: (p) => /\.swift$/.test(p) && !/\.mac\.swift$/.test(p),
  mac: (p) => /\.swift$/.test(p) && !/\.ios\.swift$/.test(p),
  android: (p) => /\.kt$/.test(p),
  windows: (p) => /\.rs$/.test(p),
};
const TEST = /(Tests?\.swift|Test\.kt|_test\.rs)$/;

/**
 * The build unit of a view the app declares itself (`native/views/<Name>.native.ts`, its
 * implementation at package.json "bakenative".views.<Name>.<family>), for `target`: on Apple the
 * generated registration compiles the generated base, the app's implementation, and the JSI
 * glue if the view has commands. Android copies commandless Kotlin views and their
 * contracts into its registration module. Windows registers built-in views only.
 */
export function appViewUnit(root: string, entry: any, target: string): any {
  const family = FAMILY[target];
  const build = entry.build?.[family];
  if (entry.source !== 'app' || !build || (family !== 'apple' && family !== 'android')) return build;
  const spec = readViewSpec(readFileSync(join(root, entry.file), 'utf8'), entry.file);
  if (family === 'android' && spec.commands.length) {
    throw new Error(
      `${entry.file}: app-declared Android native views cannot declare commands. Use props and events for Android, or branch on import.meta.env.BAKE_TARGET.`,
    );
  }
  const dir = join(root, build.path);
  if (!existsSync(dir))
    throw new Error(
      `${entry.file}: package.json "bakenative".views.${spec.name}.${family} is ${build.path}, which does not exist`,
    );
  const walk = (d: string): string[] =>
    readdirSync(d)
      .sort()
      .flatMap((e) =>
        statSync(join(d, e)).isDirectory() ? walk(join(d, e)) : [relative(dir, join(d, e)).split('\\').join('/')],
      );
  const files = targetFiles(
    walk(dir).map((path) => ({ path })),
    target,
  ).map((f) => ({ path: f.path, text: readFileSync(join(dir, f.path), 'utf8') }));
  const decl = new RegExp(
    `\\bclass\\s+(\\w+)\\s*(?:\\([^)]*\\))?\\s*:\\s*[^{]*\\b(?:${spec.name}ViewSpec|BakeNativeCustomView)\\b`,
  );
  const file = files.find((f) => decl.test(stripComments(f.text)));
  const cls = file && decl.exec(stripComments(file.text))?.[1];
  const language = family === 'android' ? 'Kotlin' : 'Swift';
  // Its native dependencies: <Name>.native.json next to the spec.
  const deps = readNativeDeps(root, join(root, entry.file), { family });
  if (!cls)
    throw new Error(
      `${build.path}: no ${target} ${language} file declares a class that subclasses ${spec.name}ViewSpec`,
    );
  if (family === 'android') {
    const pkg = /^\s*package\s+([\w.]+)/m.exec(file.text)?.[1];
    const base = viewFiles(spec, { source: basename(entry.file) }).find((f) => f.path === `${spec.name}ViewSpec.kt`)!;
    return { app: true, class: pkg ? `${pkg}.${cls}` : cls, files: [base, ...files], deps };
  }
  return {
    app: true,
    product: `BakeNativeAppView${spec.name}`,
    specModule: `BakeNativeAppView${spec.name}Spec`,
    class: cls,
    spec,
    files,
    deps,
  };
}

/** A module's implementation files on `target` (paths relative to its folder; no tests). */
export function targetFiles<T extends { path: string }>(files: readonly T[], target: string): T[] {
  const pick = LANG[target];
  return pick ? files.filter((f) => pick(f.path) && !TEST.test(f.path) && !f.path.split('/').includes('tests')) : [];
}

/**
 * The app modules on `target`: [{ name, module, files, class?, rust? }] sorted by module name,
 * with only this target's implementation files. Throws for a module without any, and (Android)
 * for a Kotlin module class it cannot find, (Windows) for more than one Rust file.
 */
export function appUnits(target: string, app: readonly AppModuleSource[]): AppModuleUnit[] {
  const out: AppModuleUnit[] = [];
  for (const m of [...app].sort((a, b) => (a.module < b.module ? -1 : a.module > b.module ? 1 : 0))) {
    const files = targetFiles(m.files, target);
    // A registry module must have this target's implementation; an app module without one is
    // implemented by the host project (a brownfield screen's module) and only gets its contract.
    if (!files.length && m.locked) throw new Error(`native/${m.name}: ${m.module} has no ${target} implementation`);
    if (!files.length) continue;
    const unit: AppModuleUnit = { name: m.name, module: m.module, locked: !!m.locked, files, deps: m.deps ?? null };
    if (target === 'android') {
      // The class is <Module>Module in the package of the file that declares it.
      const decl = new RegExp(`\\bclass\\s+${m.module}Module\\b`);
      const file = files.find((f) => decl.test(f.text));
      if (!file) throw new Error(`native/${m.name}: no Kotlin file declares class ${m.module}Module`);
      const pkg = /^\s*package\s+([\w.]+)/m.exec(file.text)?.[1];
      unit.class = pkg ? `${pkg}.${m.module}Module` : `${m.module}Module`;
      // A constructor that takes the view's Context gets it.
      unit.context = new RegExp(`\\bclass\\s+${m.module}Module\\s*\\([^)]*\\bContext\\b`).test(file.text);
    }
    if (target === 'windows') {
      if (files.length !== 1)
        throw new Error(`native/${m.name}: one Rust file per module (has ${files.map((f) => f.path).join(', ')})`);
      unit.rust = `app_${m.name.replaceAll('-', '_')}`;
    }
    out.push(unit);
  }
  return out;
}

/** UIKit and Android custom views. Desktop hosts register their GPUI implementations separately. */
export function appCustomViewUnits(target: string, views: readonly AppModuleSource[]): AppModuleUnit[] {
  if (target !== 'ios' && target !== 'android') return [];
  const builtins = ['CameraView', 'WebView'];
  const names = new Map(builtins.map((name) => [customViewTypeId(name), name]));
  const out: AppModuleUnit[] = [];
  for (const m of [...views].sort((a, b) => (a.module < b.module ? -1 : a.module > b.module ? 1 : 0))) {
    // These registry entries ship empty override classes. Registering them would hide the built-in views.
    if (m.locked && builtins.includes(m.module)) continue;
    const files = targetFiles(m.files, target);
    if (!files.length) continue;
    const id = customViewTypeId(m.module);
    const previous = names.get(id);
    if (previous && previous !== m.module)
      throw new Error(`Custom views ${previous} and ${m.module} share type ID ${id} on ${target}. Rename one view.`);
    names.set(id, m.module);
    const decl = new RegExp(`\\bclass\\s+(${m.module}(?:View)?|Bake${m.module}(?:View)?)\\b`);
    const file = files.find((f) => decl.test(f.text));
    if (!file)
      throw new Error(
        `native/${m.name}: no ${target === 'ios' ? 'Swift' : 'Kotlin'} file declares class ${m.module}View`,
      );
    const cls = decl.exec(file.text)![1]!;
    const pkg = target === 'android' && /^\s*package\s+([\w.]+)/m.exec(file.text)?.[1];
    out.push({ ...m, locked: !!m.locked, files, class: pkg ? `${pkg}.${cls}` : cls, deps: m.deps ?? null });
  }
  return out;
}

/** The app modules' files under `dir` of the registration: <dir>/<name>/<path>. */
function appSources(
  mods: readonly { name: string; files: readonly { path: string; text: string }[] }[],
  dir: string,
): { path: string; text: string }[] {
  return mods.flatMap((m) =>
    m.files.map((f) => ({ path: `${dir}/${m.name}/${f.path}`, text: f.text.replace(/\r\n/g, '\n') })),
  );
}

const q = (v: unknown): string => JSON.stringify(v);

/** One Apple target's native dependencies (merged, src/native-deps.ts): its dependency entries
 *  (package products, binary targets) and its linker settings (system frameworks). */
function appleTargetDeps(d: any): { entries: string[]; settings: string } {
  if (!d) return { entries: [], settings: '' };
  const entries = [
    ...d.apple.packages.flatMap((p: any) =>
      p.products.map((pr: string) => `.product(name: ${q(pr)}, package: ${q(p.identity)})`),
    ),
    ...d.apple.binaryTargets.map((b: any) => q(b.name)),
  ];
  const settings = d.apple.frameworks.length
    ? `, linkerSettings: [${d.apple.frameworks.map((f: string) => `.linkedFramework(${q(f)})`).join(', ')}]`
    : '';
  return { entries, settings };
}

function appleFiles(
  target: string,
  units: ModuleUnit[],
  bakenative: string,
  views: RegistrationView[],
  mods: AppModuleUnit[],
  auto: AppModuleUnit[],
  deps: any,
  where: (abs: string) => string,
  prebuilt: boolean,
  iosMinimumOSVersion?: string,
  permissions?: ResolvedPermissions,
  customViews: AppModuleUnit[] = [],
  intl?: IntlLink,
  out?: string,
): { path: string; text: string }[] {
  const host = target === 'ios' ? 'BakeNativeKit' : 'BakeNativeCore';
  // Views the app declares itself are targets of this package (appViewUnit); the others are
  // products of the BakeNative package.
  const own = views.filter((v) => v.unit.app);
  const viewRuntime = prebuilt ? host : 'BakeNativeNativeViews';
  const hasCommands = !!intl || own.some(({ unit }) => unit.spec.commands.length);
  if (intl && !out) throw new Error('Apple FormatJS registration needs an output directory');
  const archive = intl && target === 'ios' && iosIntlArchive(intl, out!);
  const intlTargets = intl
    ? `${archive ? `\n    .binaryTarget(name: "FormatJSRust", path: ${q(archive)}),` : ''}
    .target(name: "BakeAppIntl", dependencies: [${archive ? '"FormatJSRust"' : ''}], path: "Sources/BakeAppIntl",
      sources: ${JSON.stringify(['install.cpp', ...intlSources(intl)])},
      resources: [.copy("FormatJS_NOTICES.html")],
      cxxSettings: [.unsafeFlags(viewHeaders + ["-I", ${q(join(intl.sdk, 'include'))}, "-I", ${q(join(intl.sdk, 'src'))}])],
      linkerSettings: [.linkedLibrary("resolv"), .unsafeFlags([${archive ? '' : q(join(intl.sdk, 'lib/aarch64-apple-darwin/libformatjs_intl_hermes.a')) + ', '}"-Xlinker", "-u", "-Xlinker", "_bake_app_install_intl"]) ]),`
    : '';
  const products = [
    host,
    ...units.map((u) => u.unit.product),
    ...views.filter((v) => !v.unit.app).map((v) => v.unit.product),
    ...(own.length && !prebuilt ? [viewRuntime] : []),
  ];
  // The app modules' and views' native dependencies (<Name>.native.json): the packages and binary
  // targets once for the package, each target with its own products and frameworks.
  const all = deps?.all.apple ?? { packages: [], binaryTargets: [] };
  const mine = appleTargetDeps(deps?.modules);
  const packages = all.packages
    .map((p: any) => `,\n    .package(url: ${q(p.url)}, ${p.exact ? `exact: ${q(p.exact)}` : `from: ${q(p.from)}`})`)
    .join('');
  const binaries = all.binaryTargets
    .map((b: any) =>
      b.path
        ? `\n    .binaryTarget(name: ${q(b.name)}, path: ${q(where(b.path))}),`
        : `\n    .binaryTarget(name: ${q(b.name)}, url: ${q(b.url)}, checksum: ${q(b.checksum)}),`,
    )
    .join('');
  const pkg = `// swift-tools-version: 6.0
${header('//', target, units)}// The app target depends on the product BakeNativeAppModules and registers BakeNativeBundleModules.entries
// in its app-layer module registry. A module the bundles do not use is not linked.
import PackageDescription
${hasCommands ? `import Foundation\n\nlet bakeNativePath = ${JSON.stringify(bakenative)}\n${appViewIncludes}` : ''}
let package = Package(
  name: "BakeNativeAppModules",
  platforms: [.macOS("14.0"), .iOS(${JSON.stringify(iosMinimumOSVersion ?? '16.0')})],
  products: [.library(name: "BakeNativeAppModules", targets: ["BakeNativeAppModules"])],
  dependencies: [.package(name: "BakeNative", path: ${JSON.stringify(bakenative)})${packages}],
  targets: [${intlTargets}
    .target(name: "BakeNativeAppModules", dependencies: [${intl ? '\n      "BakeAppIntl",' : ''}
${products.map((p) => `      .product(name: "${p}", package: "BakeNative"),`).join('\n')}${own.map((v) => `\n      "${v.unit.product}",`).join('')}${mine.entries.map((e) => `\n      ${e},`).join('')}
    ]${mine.settings}),${own.map((v) => appViewTargets(v.unit, viewRuntime)).join('')}${binaries}
  ]${hasCommands ? ',\n  cxxLanguageStandard: .cxx17' : ''}
)
`;
  const swift = `${header('//', target, units)}${swiftBakeNativeImports([host])}
${[...units, ...views].map((u) => `import ${u.unit.product}`).join('\n')}${units.length + views.length ? '\n' : ''}
/// The first-party modules this app's bundles use, one entry each (a fresh instance per root).
public enum BakeNativeAppModules: BakeNativeModuleProvider {
  public static let names: [String] = [${[...units.map((u) => u.name), ...auto.map((m) => m.module)].map((n) => JSON.stringify(n)).join(', ')}]
  public static var entries: [BakeNativeModuleEntry] { [${[...units.map((u) => `.module { ${u.unit.class}() }`), ...auto.map((m) => `.module { ${m.module}Module() }`)].join(', ')}] }
}

/// The registry a screen takes: \`BakeNativeView(..., modules: BakeNativeBundleModules.root())\` (a static
/// link, no lookup by name; a fresh instance of each module per root). An app with its own modules
/// compiles the generated BakeNativeBundleModules.swift next to this package into its target, whose
/// \`root(...)\` takes them.
public enum BakeNativeBundleModules {
  public static var entries: [BakeNativeModuleEntry] { BakeNativeAppModules.entries }

  public static func root() -> BakeNativeModuleRegistry { BakeNativeModuleRegistry(entries: entries) }
}
${appleViews(views, customViews)}`;
  const iosPlistEntries = target === 'ios' ? permissions?.iosInfoPlist : undefined;
  return [
    { path: 'Package.swift', text: pkg },
    ...(intl
      ? [
          {
            path: 'Sources/BakeAppIntl/FormatJS_NOTICES.html',
            text: readFileSync(join(intl.sdk, 'THIRD_PARTY_NOTICES.html'), 'utf8'),
          },
          { path: 'Sources/BakeAppIntl/include/BakeAppIntl.h', text: '#pragma once\n' },
          { path: 'Sources/BakeAppIntl/install.cpp', text: intlInstaller(intl) },
          ...intlSources(intl).map((file) => ({
            path: `Sources/BakeAppIntl/${file}`,
            text: readFileSync(join(intl.sdk, 'src', file), 'utf8'),
          })),
        ]
      : []),
    { path: 'Sources/BakeNativeAppModules/BakeNativeAppModules.swift', text: swift },
    ...(iosPlistEntries && Object.keys(iosPlistEntries).length
      ? [{ path: 'Info.plist.fragment', text: renderIosInfoPlistFragment(iosPlistEntries) }]
      : []),
    // Views the app declares itself: the generated glue (from the spec, on every build) and the
    // app's implementation (copied).
    ...own.flatMap((v) => appViewSources(v.unit)),
    // The app's own modules (native/<name>): their Swift sources, copied on every build.
    ...appSources(mods, 'Sources/BakeNativeAppModules/App'),
    // Registry custom views (`kind: 'view'`): their Swift sources, copied on every build.
    ...appSources(customViews, 'Sources/BakeNativeAppModules/CustomViews'),
  ];
}

/** Header search paths of the app views' JSI glue: JSI (Hermes headers), BakeNativeViews.h and the
 *  C ABI, in the BakeNative checkout the package depends on. */
const appViewIncludes = `
/// The BakeNative checkout (the dependency's path) and the headers the views' JSI glue includes.
let bakeNativeDir = URL(fileURLWithPath: bakeNativePath, relativeTo: URL(fileURLWithPath: Context.packageDirectory + "/")).standardizedFileURL.path
let viewHeaders: [String] = ["native/hermes/artifacts/include", "native/hermes/BakeNativeJSI/include", "native/rust/apple/Sources/CBakeNativeRust/include"]
  .flatMap { ["-I", bakeNativeDir + "/" + $0] }
`;

/** The generated Swift base and the app implementation, plus C++ interop for commands. */
function appViewTargets(u: any, runtime: string): string {
  const n = u.spec.name;
  const at = `Sources/AppViews/${n}`;
  const d = appleTargetDeps(u.deps);
  const host = `.product(name: "${runtime}", package: "BakeNative")`;
  const commands = u.spec.commands.length > 0;
  const jsi = commands
    ? `\n    .target(name: "${n}ViewJSI", path: "${at}/JSI", cxxSettings: [.unsafeFlags(viewHeaders)]),`
    : '';
  const interop = commands
    ? `,\n            swiftSettings: [.interoperabilityMode(.Cxx), .unsafeFlags(["-Xfrontend", "-disable-cxx-interop-requirement-at-import"])]`
    : '';
  return `${jsi}
    .target(name: "${u.specModule}", dependencies: [${host}${commands ? `, "${n}ViewJSI"` : ''}], path: "${at}/Spec"${interop}),
    .target(name: "${u.product}", dependencies: [${host}, "${u.specModule}"${d.entries.map((e) => `, ${e}`).join('')}], path: "${at}/View"${d.settings}),`;
}

/** An app view's files in the package: the generated Apple glue and the implementation. */
function appViewSources(u: any): { path: string; text: string }[] {
  const n = u.spec.name;
  const at = `Sources/AppViews/${n}`;
  const gen = viewFiles(u.spec);
  const pick = (p: string) => gen.find((f) => f.path === p)?.text ?? '';
  return [
    { path: `${at}/Spec/${n}ViewSpec.swift`, text: pick(`apple/${n}ViewSpec/${n}ViewSpec.swift`) },
    ...(u.spec.commands.length
      ? [
          { path: `Sources/AppViews/${n}ViewJSI.h`, text: pick(`${n}ViewJSI.h`) },
          { path: `${at}/JSI/${n}ViewJSIApple.cpp`, text: pick(`apple/${n}ViewJSI/${n}ViewJSIApple.cpp`) },
          { path: `${at}/JSI/include/${n}ViewJSIApple.h`, text: pick(`apple/${n}ViewJSI/include/${n}ViewJSIApple.h`) },
          { path: `${at}/Spec/${n}ViewInterop.swift`, text: pick(`apple/${n}ViewSpec/${n}ViewInterop.swift`) },
        ]
      : []),
    ...u.files.map((f: { path: string; text: string }) => ({
      path: `${at}/View/${f.path}`,
      text: f.text.replace(/\r\n/g, '\n'),
    })),
  ];
}

/** The views half (plain Swift, no Objective-C): the host view calls `BakeNativeAppViews.views()`
 *  through the static link, never by name (docs/design/native-views.md, "Registration"). */
function appleViews(views: RegistrationView[], customViews: AppModuleUnit[] = []): string {
  const customBlock = customViews.length
    ? `\n  public static let customViewNames: [String] = [${customViews.map((v) => JSON.stringify(v.module)).join(', ')}]\n  @MainActor public static func registerCustomViews() {\n${customViews.map((v) => `    BakeNativeCustomViewRegistry.shared.register(name: ${JSON.stringify(v.module)}) { ${v.class}() }`).join('\n')}\n  }`
    : '';
  return `
/// The native views this app's bundles use (manifest.json requires.views): the host registers
/// each type directly; a view the bundles do not use is not linked.
public enum BakeNativeAppViews {
  public static let names: [String] = [${views.map((v) => JSON.stringify(v.name)).join(', ')}]
  public static func views() -> [any BakeNativeNativeViewType.Type] { [${views.map((v) => `${v.unit.class}.self`).join(', ')}] }${customBlock}
}
`;
}

/** `minSdk`: bake.config.ts android.minSdk. The module declares it (a host app below it fails the
 *  manifest merge instead of running effects its API level cannot draw) and `min-sdk` holds it
 *  for the app's Gradle build (`minSdk` of the app template). */
function androidFiles(
  target: string,
  units: ModuleUnit[],
  views: RegistrationView[],
  minSdk: number,
  mods: AppModuleUnit[],
  auto: AppModuleUnit[] = [],
  deps: any = null,
  where: ((abs: string) => string) | null = null,
  permissions?: ResolvedPermissions,
  customViews: AppModuleUnit[] = [],
  intl?: IntlLink,
): { path: string; text: string }[] {
  // Native views with commands: the app's view library (libbakeapp-views.so), each view's generated
  // kolibri bridge (<Name>ViewAndroid.h over <Name>ViewJSI.h) installed on every runtime by the
  // engine hook (native/android/bakenative/src/main/cpp/BakeNativeViewsAndroid.h).
  const native = views.filter((v) => v.unit.bridge);
  const own = views.filter((v) => v.unit.app).map(({ name, unit }) => ({ name, files: unit.files }));
  const projects = [...units, ...views.filter((v) => !v.unit.app)];
  const includes = native
    .map(
      (v) => `rootProject.project(${JSON.stringify(v.unit.project)}).projectDir.resolve(${JSON.stringify(v.unit.jsi)})`,
    )
    .join(', ');
  // The app modules' and views' native dependencies (<Name>.native.json): Maven artifacts, jniLibs
  // and Kotlin source folders, in this module (views are compiled into it too).
  const nd = deps?.all.android ?? { maven: [], jniLibs: [], sources: [] };
  const libraries = nd.maven.map((m: any) => `    implementation(${q(m.coordinate)})`);
  // Paths, not Providers or files: AGP 9's source set API takes strings here (as the repository's
  // registry-modules and bakenative-text-runner do).
  const sourceDirs = [
    ...nd.sources.map((d: string) => `        getByName("main").kotlin.srcDir(${q(where!(d))})`),
    ...nd.jniLibs.map((j: any) => `        getByName("main").jniLibs.srcDir(${q(where!(j.path))})`),
  ];
  const sourceSets = sourceDirs.length ? `\n    sourceSets {\n${sourceDirs.join('\n')}\n    }` : '';
  const defaults =
    native.length || intl
      ? `
    defaultConfig {
        minSdk = ${minSdk}
        ndk {
            abiFilters += providers.gradleProperty("bakenative.abis").orElse("arm64-v8a").get()
                .split(',').map { it.trim() }.filter { it.isNotEmpty() }
        }
        externalNativeBuild {
            cmake {
                // kolibri's Prefab package and Hermes need the shared C++ runtime.
                arguments += listOf(
                    "-DANDROID_STL=c++_shared",
                    "-DBAKENATIVE_ANDROID=" + rootProject.project(":bakenative").projectDir.invariantSeparatorsPath,
${native.length ? `                    "-DBAKE_VIEW_INCLUDES=" + listOf(${includes}).joinToString(";") { it.invariantSeparatorsPath },\n` : ''}                )
            }
        }
    }
    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }`
      : `
    defaultConfig { minSdk = ${minSdk} }`;
  const gradle = `${header('//', target, units)}// A library module of the host app's build: include it (settings.gradle.kts) with the module
// projects it names and depend on it from the app. BakeNativeView registers what BakeNativeAppModules
// returns with the core built-ins. A module the bundles do not use is not in the APK.
plugins {
    alias(libs.plugins.android.library)
${native.length ? '    alias(libs.plugins.kolibri)\n' : ''}}

android {
    namespace = "com.bakenative.generated"
    compileSdk = 37${defaults}${sourceSets}
}

dependencies {
    implementation(project(":modules"))
    // BakeNativeAppViews returns com.bakenative.views types (the host library).
    implementation(project(":bakenative"))
${projects.map((u) => `    implementation(project(${JSON.stringify(u.unit.project)}))`).join('\n')}${projects.length ? '\n' : ''}${libraries.map((l: string) => `${l}\n`).join('')}}
`;
  const kotlin = `${header('//', target, units)}package com.bakenative.generated

import android.content.Context
import com.bakenative.modules.BakeNativeModule

/**
 * The first-party modules this app's bundles use. BakeNativeView finds this object by name and
 * registers them with the core built-ins; build your own list with \`modules(context)\`.
 */
object BakeNativeAppModules {
    @JvmField val names: List<String> = listOf(${[...units.map((u) => u.name), ...auto.map((m) => m.module)].map((n) => JSON.stringify(n)).join(', ')})

    @JvmStatic fun modules(context: Context): List<BakeNativeModule> = listOf(${[...units.map((u) => `${u.unit.class}(context)`), ...auto.map((m) => `${m.class}(${m.context ? 'context' : ''})`)].join(', ')})
}

/** The native views this app's bundles use (manifest.json requires.views); the host registers them directly. */
object BakeNativeAppViews {
    @JvmField val names: List<String> = listOf(${views.map((v) => JSON.stringify(v.name)).join(', ')})

    /** Each view's spec signature: an BakeNativePackage's \`provides.views\` (what OTA bundles may require). */
    @JvmField val signatures: Map<String, String> = mapOf(${views.map((v) => `${JSON.stringify(v.name)} to ${JSON.stringify(v.signature ?? '')}`).join(', ')})

    /** Fresh instances for one root: \`bakeNativeView.views.registerAll(BakeNativeAppViews.views())\` before \`load\`. */
    @JvmStatic fun views(): List<com.bakenative.views.BakeNativeNativeView<*>> {
${native.length ? '        com.bakenative.views.NativeViews.load("bakeapp-views") // their commands: src/main/cpp\n' : ''}        return listOf(${views.map((v) => `${v.unit.class}()`).join(', ')})
    }${
      customViews.length
        ? `\n\n    @JvmField val customViewNames: List<String> = listOf(${customViews.map((v) => JSON.stringify(v.module)).join(', ')})\n\n    @JvmStatic fun registerCustomViews() {\n${customViews.map((v) => `        com.bakenative.BakeNativeCustomViewRegistry.register(${JSON.stringify(v.module)}) { ctx -> ${v.class}(ctx) }`).join('\n')}\n    }`
        : ''
    }
}
`;
  const hasAndroidPerms =
    permissions && (permissions.androidUsesPermissions.length > 0 || permissions.androidUsesFeatures.length > 0);
  const files = [
    { path: 'build.gradle.kts', text: gradle },
    { path: 'src/main/kotlin/com/bakenative/generated/BakeNativeAppModules.kt', text: kotlin },
    // The app's minSdk (bake.config.ts android.minSdk or targets android.minSdk), read by the app's build.gradle.kts.
    { path: 'min-sdk', text: `${minSdk}\n` },
    ...(hasAndroidPerms
      ? [
          {
            path: 'src/main/AndroidManifest.xml',
            text: renderAndroidPermissionsManifest(permissions.androidUsesPermissions, permissions.androidUsesFeatures),
          },
        ]
      : []),
    // The app's own modules (native/<name>): their Kotlin sources, copied on every build.
    ...appSources(mods, 'src/main/kotlin/app'),
    ...appSources(own, 'src/main/kotlin/app-views'),
    ...appSources(customViews, 'src/main/kotlin/app-custom-views'),
  ];
  if (!native.length && !intl) return files;
  if (intl)
    files.push(
      { path: 'src/main/cpp/intl.cpp', text: intlInstaller(intl) },
      {
        path: 'src/main/assets/FormatJS_NOTICES.html',
        text: readFileSync(join(intl.sdk, 'THIRD_PARTY_NOTICES.html'), 'utf8'),
      },
    );
  const intlCmake = intl
    ? `
set(SDK [==[${intl.sdk.replaceAll('\\', '/')}]==])
if(ANDROID_ABI STREQUAL "arm64-v8a")
  set(triple aarch64-linux-android)
elseif(ANDROID_ABI STREQUAL "x86_64")
  set(triple x86_64-linux-android)
else()
  message(FATAL_ERROR "Unsupported BakeNative Intl ABI: \${ANDROID_ABI}")
endif()
add_library(bakeapp-intl SHARED intl.cpp ${intlSources(intl)
        .map((f) => `"\${SDK}/src/${f}"`)
        .join(' ')})
target_include_directories(bakeapp-intl PRIVATE "\${SDK}/include" "\${BAKENATIVE_ANDROID}/build/hermes-include")
target_link_directories(bakeapp-intl PRIVATE "\${BAKENATIVE_ANDROID}/build/rustJniLibs/\${ANDROID_ABI}")
target_compile_options(bakeapp-intl PRIVATE -fexceptions -ffunction-sections -fdata-sections -fvisibility=hidden)
target_link_libraries(bakeapp-intl PRIVATE "\${SDK}/lib/\${triple}/libformatjs_intl_hermes.a" hermesvm dl m)
target_link_options(bakeapp-intl PRIVATE "LINKER:--no-undefined,--gc-sections,--exclude-libs,ALL,-z,max-page-size=16384")
`
    : '';
  files.push({
    path: 'src/main/cpp/CMakeLists.txt',
    text: `${header('#', target, units)}# The app's view library: the commands of the native views the bundles use (JSI host functions ->
# kolibri -> Kotlin). Links the host's prebuilt core and Hermes (build-rust.sh) and kolibri (Prefab).
cmake_minimum_required(VERSION 3.22.1)
project(bakeapp_views CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
${intlCmake}${
      native.length
        ? `find_package(kolibri-android REQUIRED CONFIG)
add_library(bakeapp-views SHARED views.cpp)
target_include_directories(bakeapp-views PRIVATE
  "\${BAKENATIVE_ANDROID}/src/main/cpp"
  "\${BAKENATIVE_ANDROID}/build/hermes-include"
  "\${BAKENATIVE_ANDROID}/../../hermes/BakeNativeJSI/include"
  "\${BAKENATIVE_ANDROID}/../../hermes/BakeNativeHermes/include"
  \${BAKE_VIEW_INCLUDES})
target_link_directories(bakeapp-views PRIVATE "\${BAKENATIVE_ANDROID}/build/rustJniLibs/\${ANDROID_ABI}")
target_link_libraries(bakeapp-views PRIVATE kolibri-android::kolibri bakenative bakehermes hermesvm)
target_link_options(bakeapp-views PRIVATE "LINKER:--no-undefined")
`
        : ''
    }`,
  });
  if (!native.length) return files;
  files.push({
    path: 'src/main/cpp/views.cpp',
    text: `${header('//', target, units)}// The app's view library: JNI_OnLoad loads kolibri, registers the runtime natives and the engine
// hook, and resolves each view's Kotlin entry points once (BakeNativeViewsAndroid.h).
#include <jni.h>
${native.map((v) => `#include "${v.unit.bridge}"`).join('\n')}

namespace {
void install(facebook::jsi::Runtime &rt, bake_engine *engine) {
${native.map((v, i) => `  ${v.unit.namespace}::install(rt, engine, ${i});`).join('\n')}
}
}  // namespace

extern "C" JNIEXPORT jint JNI_OnLoad(JavaVM *vm, void *) {
  jint version = bake::views::android::onLoad(vm, {{${native.map((v) => JSON.stringify(v.name)).join(', ')}}, install});
  JNIEnv *env = expo::kolibri::getEnv();
${native.map((v) => `  ${v.unit.namespace}::warm(env);`).join('\n')}
  return version;
}
`,
  });
  return files;
}

/** native/rust/Cargo.toml [patch.crates-io], as [crate, path in native/rust]: the vendored crates
 *  every crate built against the BakeNative checkout needs (a test keeps it equal to that file). */
export const CARGO_PATCHES = [['taffy', 'vendor/taffy']];

function windowsFiles(
  target: string,
  units: ModuleUnit[],
  bakenative: string,
  views: RegistrationView[],
  mods: AppModuleUnit[],
  auto: AppModuleUnit[] = [],
  contracts: ModuleSpec[] = [],
  deps: any = null,
  where: ((abs: string) => string) | null = null,
): { path: string; text: string }[] {
  // The app modules' crates (<Name>.native.json windows.crates): exact versions, pinned with =.
  const crates = (deps?.all.windows.crates ?? [])
    .map((c: any) => {
      const parts = [c.version ? `version = ${q(`=${c.version}`)}` : `path = ${q(where!(c.path))}`];
      if (c.features.length) parts.push(`features = [${c.features.map(q).join(', ')}]`);
      if (c.defaultFeatures === false) parts.push('default-features = false');
      return `${c.name} = { ${parts.join(', ')} }\n`;
    })
    .join('');
  const features = [...units, ...views].map((u) => u.unit.feature);
  if (mods.length) features.push('generated');
  const toml = `${header('#', target, units)}# The host app depends on this crate; it links bake-runtime and any app-owned native modules.
[package]
name = "bakenative-app-modules"
version = "0.0.0"
edition = "2024"
publish = false

[lib]
path = "lib.rs"

[dependencies]
bake-runtime = { path = ${JSON.stringify(`${bakenative}/native/rust/crates/bake-runtime`)} }
${crates ? `\n[target.'cfg(windows)'.dependencies]\n${crates}` : ''}
# The BakeNative workspace's patches (native/rust/Cargo.toml), for \`cargo check\` of this crate on its
# own; a host whose crate depends on this one carries them itself (Cargo reads a root's patches).
[patch.crates-io]
${CARGO_PATCHES.map(([name, path]) => `${name} = { path = ${JSON.stringify(`${bakenative}/native/rust/${path}`)} }`).join('\n')}
`;
  // The app's own modules: each one's Rust file, copied to app/<name>/, is a module of this crate.
  const appMods = mods
    .map(
      (m) => `
#[cfg(windows)]
#[path = ${JSON.stringify(`app/${m.name}/${m.files[0].path}`)}]
mod ${m.rust};
`,
    )
    .join('');
  const rs = `${header('//', target, units)}
/// The first-party modules this crate turns on in bake-host-windows (sorted).
pub const MODULES: &[&str] = &[${units.map((u) => JSON.stringify(u.name)).join(', ')}];

/// The native views this crate turns on (manifest.json requires.views, sorted).
pub const VIEWS: &[&str] = &[${views.map((v) => JSON.stringify(v.name)).join(', ')}];

/// The app modules' contracts (generated from their specs) and \`bundle_modules::root(...)\`.
pub mod bundle_modules;
${contracts.map((c) => `pub mod ${specSnake(c.name)}_spec;\n`).join('')}
/// The app's own modules the bundles use (native/<name>, sorted by module name).
pub const APP_MODULES: &[&str] = &[${auto.map((m) => JSON.stringify(m.module)).join(', ')}];
${appMods}
/// Fresh instances of the app's own modules for one view: the host registers them next to the
/// built-ins (\`options.modules.register_arc(m)\` for each).
#[cfg(windows)]
pub fn modules() -> Vec<std::sync::Arc<dyn bake_runtime::modules::NativeModule>> {
    vec![${auto.map((m) => `${specSnake(m.module)}_spec::${specSnake(m.module)}_module(${m.rust}::${m.module}Module::default())`).join(', ')}]
}
`;
  return [
    { path: 'Cargo.toml', text: toml },
    { path: 'lib.rs', text: rs },
    // The app's own modules (native/<name>): their Rust sources, copied on every build.
    ...appSources(mods, 'app'),
  ];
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
 * The app modules for the registration (src/registry.ts appModules, those the bundles use):
 * [{ name, module, locked, files: [{ path, text }], deps }]; `locked`: in bake-modules.json (a registry
 * module: the generated code creates it); `deps`: its native dependencies (src/native-deps.ts) or null.
 * `target`: only its host family's dependency paths must exist.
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
