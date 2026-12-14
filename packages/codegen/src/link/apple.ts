import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { intlInstaller, intlSources, iosIntlArchive, type IntlLink } from '@bake-native/compiler';
import { renderIosInfoPlistFragment, type ResolvedPermissions } from '../permissions.ts';
import { swiftBakeNativeImports } from '../specs/swift.ts';
import { viewFiles } from '../views/emit.ts';
import {
  appSources,
  linkHeader,
  type AppModuleUnit,
  type ModuleUnit,
  type RegistrationView,
} from './types.ts';

const q = (v: unknown): string => JSON.stringify(v);

/** Header search paths of the app views' JSI glue: JSI (Hermes headers), BakeNativeViews.h and the
 *  C ABI, in the BakeNative checkout the package depends on. */
const appViewIncludes = `
/// The BakeNative checkout (the dependency's path) and the headers the views' JSI glue includes.
let bakeNativeDir = URL(fileURLWithPath: bakeNativePath, relativeTo: URL(fileURLWithPath: Context.packageDirectory + "/")).standardizedFileURL.path
let viewHeaders: [String] = ["native/hermes/artifacts/include", "native/hermes/BakeNativeJSI/include", "native/rust/apple/Sources/CBakeNativeRust/include"]
  .flatMap { ["-I", bakeNativeDir + "/" + $0] }
`;

/** One Apple target's native dependencies: its dependency entries (package products, binary targets)
 *  and its linker settings (system frameworks). */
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

export function appleFiles(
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
${linkHeader('//', target, units)}// The app target depends on the product BakeNativeAppModules and registers BakeNativeBundleModules.entries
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
  const swift = `${linkHeader('//', target, units)}${swiftBakeNativeImports([host])}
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
