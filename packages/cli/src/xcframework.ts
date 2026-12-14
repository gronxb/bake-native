// Binary distribution: Swift frameworks built straight with swiftc/clang (no Xcode project), packed
// into XCFrameworks, plus the Swift package that hands them to a host app.
//
//   BakeNative.xcframework       the runtime (BakeNativeKit on iOS, BakeNativeAppKit on mac): core + CSS /
//                             layout / SVG engines + the C ABI + HermesBridge + static Hermes, one
//                             Swift module per slice (tools/build-xcframework builds it)
//   <Product>.xcframework     an app: its bundle (app.hbc, app.baked, app.css, manifest.json) as
//                             framework resources + a generated Swift entry point (`bake package spm`)
//
// Every framework is built with library evolution and ships only its .swiftinterface (no binary
// .swiftmodule), so any later Swift compiler can import it, and what a client sees is exactly the
// textual interface: no C / C++ modules in it, so clients never need C++ interop.
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { frameworkBundleVersions } from '@bake-native/compiler';
import { coreSource, packageRoot } from './package-root.ts';
import { moduleUnits } from './native-link.ts';
import { swiftSpec } from './native-specs.ts';

/** Deployment targets: keep equal to Package.swift and build-hermes (--macos / --ios). */
export const IOS_MIN = '16.0';
export const MACOS_MIN = '14.0';

/** One framework slice per entry. Desktop (macOS + Windows) uses Rust bake-host-gpui. */
export const SLICES: Record<string, { sdk: string; target: string; triple: string; platform: string; os: string }> = {
  ios: {
    sdk: 'iphoneos',
    target: `arm64-apple-ios${IOS_MIN}`,
    triple: 'arm64-apple-ios',
    platform: 'iPhoneOS',
    os: 'ios',
  },
  'ios-sim': {
    sdk: 'iphonesimulator',
    target: `arm64-apple-ios${IOS_MIN}-simulator`,
    triple: 'arm64-apple-ios-simulator',
    platform: 'iPhoneSimulator',
    os: 'ios',
  },
};
/** Slices per `bake` target. */
export const TARGET_SLICES: Record<string, string[]> = { ios: ['ios', 'ios-sim'] };
/** Runtime module per OS: what host apps `import`. */
export const RUNTIME_MODULE: Record<string, string> = { ios: 'BakeNativeKit' };

const sdkPaths: Record<string, string> = {};
export function sdkPath(sdk: string): string {
  return (sdkPaths[sdk] ??= execFileSync('xcrun', ['--sdk', sdk, '--show-sdk-path'], { encoding: 'utf8' }).trim());
}

export function swiftVersion(): string {
  return execFileSync('xcrun', ['swiftc', '--version'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

/** Runs a tool, collecting output; rejects with the tail of the output on failure. */
export function run(
  cmd: string,
  args: string[],
  { cwd, quiet = true }: { cwd?: string; quiet?: boolean } = {},
): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => {
      out += d;
      if (!quiet) process.stdout.write(d);
    });
    p.stderr.on('data', (d) => {
      out += d;
      if (!quiet) process.stderr.write(d);
    });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolvePromise(out);
      else
        reject(
          new Error(
            `${cmd} ${args.slice(0, 3).join(' ')}... failed (${code}):\n${
              out
                .split('\n')
                .filter((l) => /error|undefined|Undefined|^\s+"_|referenced from/.test(l))
                .slice(0, 40)
                .join('\n') || out.slice(-4000)
            }`,
          ),
        );
    });
  });
}

export function listFiles(dir: string, ext?: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p, ext));
    else if (!ext || e.name.endsWith(ext)) out.push(p);
  }
  return out.sort();
}

export function hashFiles(files: string[], extra = ''): string {
  const h = createHash('sha256');
  h.update(extra);
  for (const f of files) h.update(f).update('\0').update(readFileSync(f)).update('\0');
  return h.digest('hex').slice(0, 16);
}

function plist(dict: Record<string, any>): string {
  const v = (x: any): string => (Array.isArray(x) ? `<array>${x.map(v).join('')}</array>` : `<string>${x}</string>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${Object.entries(dict)
  .map(([k, x]) => `  <key>${k}</key>${v(x)}`)
  .join('\n')}
</dict>
</plist>
`;
}

/**
 * Compiles one framework slice.
 *   module          Swift module = framework name
 *   swift           Swift sources (already staged: unique basenames)
 *   cxx             C++ sources, compiled with hidden visibility (never exported)
 *   includes        -I for C++ and for Swift's Clang importer (private module maps live here)
 *   frameworkPaths  -F (e.g. the runtime slice an app framework links against)
 *   frameworks      -framework to link
 *   staticLibs      [{ dir, name }] linked with -hidden-l: everything in them stays private
 *   keepSymbols    linker roots to retain despite dead stripping
 *   resources       directory copied into the framework's resources as `resourcesName`
 *   localizations   directory of compiled <lang>.lproj copied into the framework's resources
 *   extraResources  directory whose files are copied into the framework's resources (the
 *                   runtime's THIRD_PARTY_NOTICES.txt / .json)
 */
export async function buildFramework({
  module,
  slice,
  swift,
  cxx = [],
  includes = [],
  frameworkPaths = [],
  frameworks = [],
  staticLibs = [],
  keepSymbols = [],
  resources,
  resourcesName,
  localizations,
  extraResources,
  bundleId,
  version,
  work,
  out,
  isStatic = false,
  swiftFlags = [],
}: any) {
  const s = SLICES[slice];
  const sdk = sdkPath(s.sdk);
  const obj = join(work, 'obj');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(obj, { recursive: true });

  const objects = await Promise.all(
    cxx.map(async (src: string) => {
      const o = join(obj, basename(src).replace(/\.\w+$/, '.o'));
      await run('xcrun', [
        '--sdk',
        s.sdk,
        'clang++',
        '-target',
        s.target,
        '-isysroot',
        sdk,
        '-std=c++17',
        '-O2',
        '-fvisibility=hidden',
        '-fvisibility-inlines-hidden',
        '-fno-common',
        ...includes.flatMap((i: string) => ['-I', i]),
        '-c',
        src,
        '-o',
        o,
      ]);
      return o;
    }),
  );

  const mod = join(work, 'mod');
  mkdirSync(mod, { recursive: true });
  const binary = join(work, module);
  const iface = join(mod, `${s.triple}.swiftinterface`);
  const privIface = join(mod, `${s.triple}.private.swiftinterface`);
  await run('xcrun', [
    '--sdk',
    s.sdk,
    'swiftc',
    '-module-name',
    module,
    '-parse-as-library',
    '-language-mode',
    '6',
    '-target',
    s.target,
    '-sdk',
    sdk,
    '-O',
    '-whole-module-optimization',
    '-num-threads',
    '8',
    '-enable-library-evolution',
    '-verify-emitted-module-interface',
    '-emit-module',
    '-emit-module-path',
    join(work, `${module}.swiftmodule`),
    '-emit-module-interface-path',
    iface,
    '-emit-private-module-interface-path',
    privIface,
    '-module-cache-path',
    join(dirname(work), 'module-cache'),
    '-emit-library',
    '-o',
    binary,
    ...includes.flatMap((i: string) => ['-I', i]),
    ...swiftFlags,
    ...frameworkPaths.flatMap((f: string) => ['-F', f]),
    // A static framework (an app package) is an archive: the host links it and the
    // frameworks it imports; no linker flags of its own.
    ...(isStatic ? ['-static', ...objects, ...swift] : linkFlags()),
  ]);
  function linkFlags(): string[] {
    return [
      ...frameworks.flatMap((f: string) => ['-framework', f]),
      '-Xlinker',
      '-install_name',
      '-Xlinker',
      s.os === 'mac' ? `@rpath/${module}.framework/Versions/A/${module}` : `@rpath/${module}.framework/${module}`,
      '-Xlinker',
      '-dead_strip',
      // No C++ API is public: hide every C++ symbol, including weak ones a header forced to default
      // visibility (e.g. facebook::hermes::IHermesRootAPI::uuid).
      ...(staticLibs.length || cxx.length ? ['-Xlinker', '-unexported_symbol', '-Xlinker', '__Z*'] : []),
      ...keepSymbols.flatMap((symbol: string) => ['-Xlinker', '-u', '-Xlinker', symbol]),
      ...staticLibs.flatMap((l: any) => ['-L', l.dir, '-Xlinker', `-hidden-l${l.name}`]),
      ...(staticLibs.length || cxx.length ? ['-lc++'] : []),
      ...objects,
      ...swift,
    ];
  }

  // Framework bundle (iOS: flat; macOS: Versions/A + symlinks).
  const fw = join(out, `${module}.framework`);
  rmSync(fw, { recursive: true, force: true });
  const root = s.os === 'mac' ? join(fw, 'Versions/A') : fw;
  const res = s.os === 'mac' ? join(root, 'Resources') : root;
  mkdirSync(join(root, 'Modules', `${module}.swiftmodule`), { recursive: true });
  mkdirSync(res, { recursive: true });
  cpSync(binary, join(root, module));
  for (const f of readdirSync(mod)) cpSync(join(mod, f), join(root, 'Modules', `${module}.swiftmodule`, f));
  const info = {
    CFBundleDevelopmentRegion: 'en',
    CFBundleExecutable: module,
    CFBundleIdentifier: bundleId,
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleName: module,
    CFBundlePackageType: 'FMWK',
    ...frameworkBundleVersions(version),
    CFBundleSupportedPlatforms: [s.platform],
    ...(s.os === 'mac' ? { LSMinimumSystemVersion: MACOS_MIN } : { MinimumOSVersion: IOS_MIN }),
  };
  writeFileSync(join(res, 'Info.plist'), plist(info));
  if (resources) cpSync(resources, join(res, resourcesName ?? basename(resources)), { recursive: true });
  // Compiled string tables (<lang>.lproj), found through the framework bundle.
  if (localizations)
    for (const l of readdirSync(localizations)) cpSync(join(localizations, l), join(res, l), { recursive: true });
  if (extraResources)
    for (const f of readdirSync(extraResources)) cpSync(join(extraResources, f), join(res, f), { recursive: true });
  if (s.os === 'mac') {
    symlinkSync('A', join(fw, 'Versions/Current'));
    for (const name of [module, 'Modules', 'Resources']) symlinkSync(`Versions/Current/${name}`, join(fw, name));
  }
  return { framework: fw, interface: iface, privateInterface: privIface, resources: res };
}

export async function createXCFramework(frameworks: string[], output: string): Promise<string> {
  rmSync(output, { recursive: true, force: true });
  await run('xcodebuild', ['-create-xcframework', ...frameworks.flatMap((f) => ['-framework', f]), '-output', output]);
  return output;
}

/**
 * Zips an xcframework for remote hosting; returns { zip, checksum } (the SHA-256 that
 * `swift package compute-checksum` prints). With `reuse`, an existing zip newer than the
 * xcframework is kept, so every package shipping the same runtime gets the same checksum.
 */
export async function zipForSwiftPM(xcframework: string, { reuse = false }: { reuse?: boolean } = {}) {
  const zip = `${xcframework}.zip`;
  const fresh = reuse && existsSync(zip) && statSync(zip).mtimeMs >= statSync(join(xcframework, 'Info.plist')).mtimeMs;
  if (!fresh) {
    rmSync(zip, { force: true });
    await run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', xcframework, zip]);
  }
  return { zip, checksum: createHash('sha256').update(readFileSync(zip)).digest('hex') };
}

/** The runtime slice directory inside an xcframework (where `<Module>.framework` lives). */
export function xcframeworkSlice(xcframework: string, slice: string): string {
  const want = ({ ios: 'ios-arm64', 'ios-sim': 'ios-arm64-simulator', mac: 'macos-arm64' } as Record<string, string>)[
    slice
  ];
  const dir = join(xcframework, want);
  if (!existsSync(dir)) throw new Error(`${xcframework} has no ${want} slice`);
  return dir;
}

// ---------------------------------------------------------------- app frameworks

/** Swift identifier for a product name ("my-app" -> "MyApp"). */
export function productName(raw: string): string {
  const name = raw
    .replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : ''))
    .replace(/^[a-z]/, (c) => c.toUpperCase());
  if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) throw new Error(`"${raw}" is not usable as a Swift module name`);
  if (/^BakeNative/.test(name)) throw new Error(`product name "${name}" clashes with the BakeNative runtime modules`);
  return name;
}

/** Shared Signal Engine (`BakeNativeRootView`) Swift 6 entry point for both `bake package ios` and `bake package spm`. */
function iosFeatureEntrySwift(
  product: string,
  {
    command,
    runtimeImport = true,
    includePackageManifest = false,
  }: { command: string; runtimeImport?: boolean; includePackageManifest?: boolean },
): string {
  const importRuntime = runtimeImport ? `@_exported import BakeNativeKit\n` : '';
  const manifestProp = includePackageManifest
    ? `
  /// \`BakeNativePackage.json\` shipped inside the framework bundle.
  public static var packageManifestURL: URL {
    bundleDirectory.appendingPathComponent("BakeNativePackage.json")
  }
`
    : '';
  return `// Generated by \`${command}\`. Do not edit.
${importRuntime}import Foundation
import SwiftUI
import UIKit

private final class ${product}BundleToken {}

/// ${product}: a BakeNative Micro-Native feature package backed by \`BakeNativeRootView\`.
/// Mount it full screen (\`makeViewController\`) or inline inside any native scroll view / list
/// (\`makeView(fitsContent: true)\` / \`${product}View(fitsContent: true)\`).
public enum ${product} {
  /// Embedded bundle directory (\`app.hbc\`, \`frame.baked\`, \`app.css\`, \`manifest.json\`, assets).
  public static var bundleDirectory: URL {
    let own = Bundle(for: ${product}BundleToken.self).bundleURL
    if own.lastPathComponent == "${product}.framework" {
      return own.appendingPathComponent("BakeNativeApp", isDirectory: true)
    }
    let main = Bundle.main
    for base in [main.privateFrameworksURL, main.resourceURL].compactMap({ $0 }) {
      let dir = base.appendingPathComponent("${product}.framework/BakeNativeApp", isDirectory: true)
      if FileManager.default.fileExists(atPath: dir.appendingPathComponent("manifest.json").path) {
        return dir
      }
    }
    return (main.privateFrameworksURL ?? main.bundleURL).appendingPathComponent(
      "${product}.framework/BakeNativeApp",
      isDirectory: true
    )
  }

  /// \`manifest.json\` shipped inside the framework bundle.
  public static var manifestURL: URL {
    bundleDirectory.appendingPathComponent("manifest.json")
  }
${manifestProp}
  /// Optional staged OTA update directory. When set, new views load from this directory instead of \`bundleDirectory\`.
  @MainActor public private(set) static var updateDirectory: URL? = nil

  /// Switches future mounts of this feature to a staged OTA bundle directory (pass \`nil\` to revert to the embedded bundle).
  @MainActor public static func use(update directory: URL?) {
    updateDirectory = directory
  }

  @MainActor public static var activeBundleDirectory: URL {
    updateDirectory ?? bundleDirectory
  }

  /// Fills an existing container without taking over the host's navigation.
  @MainActor
  @discardableResult
  public static func mount(
    in container: UIView,
    initialProps: [String: Any]? = nil,
    screen: String? = nil,
    params: [String: String]? = nil,
    deferHermes: Bool = true,
    configure: @MainActor (BakeNativeRootView) -> Void = { _ in }
  ) -> BakeNativeRootView {
    let rootView = BakeNativeRootView()
    rootView.initialProps = initialProps
    configure(rootView)
    let directory = activeBundleDirectory
    rootView.mount(in: container) { root, size in
      root.loadBundle(
        at: directory, screen: screen, params: params, initialSize: size, deferHermes: deferHermes
      )
    }
    return rootView
  }

  /// Creates a \`BakeNativeRootView\` for either full-screen or inline (\`fitsContent: true\`) embedding.
  /// \`configure\` runs before \`loadBundle\` so the host can register per-root modules, \`onContentHeight\`, or \`onHydrated\`.
  /// Call \`destroy()\` when the view is permanently removed.
  @MainActor
  public static func makeView(
    fitsContent: Bool = false,
    initialProps: [String: Any]? = nil,
    initialSize: CGSize? = nil,
    screen: String? = nil,
    params: [String: String]? = nil,
    deferHermes: Bool = true,
    configure: (@MainActor (BakeNativeRootView) -> Void)? = nil
  ) -> BakeNativeRootView {
    let rootView = BakeNativeRootView()
    rootView.fitsContent = fitsContent
    rootView.initialProps = initialProps
    configure?(rootView)
    rootView.loadBundle(
      at: activeBundleDirectory,
      screen: screen,
      params: params,
      initialSize: initialSize,
      deferHermes: deferHermes
    )
    return rootView
  }

  /// Creates a full-screen \`UIViewController\` hosting this feature inside a \`BakeNativeRootView\`.
  @MainActor
  public static func makeViewController(
    initialProps: [String: Any]? = nil,
    screen: String? = nil,
    params: [String: String]? = nil,
    deferHermes: Bool = true,
    configure: (@MainActor (BakeNativeRootView) -> Void)? = nil
  ) -> UIViewController {
    ${product}ViewController(
      bundleDir: activeBundleDirectory,
      initialProps: initialProps,
      screen: screen,
      params: params,
      deferHermes: deferHermes,
      configure: configure
    )
  }
}

@MainActor
private final class ${product}ViewController: UIViewController {
  private let rootView = BakeNativeRootView()
  private let bundleDir: URL
  private let initialProps: [String: Any]?
  private let screen: String?
  private let params: [String: String]?
  private let deferHermes: Bool
  private let configure: (@MainActor (BakeNativeRootView) -> Void)?
  private var didLoadBundle = false

  init(
    bundleDir: URL,
    initialProps: [String: Any]?,
    screen: String?,
    params: [String: String]?,
    deferHermes: Bool,
    configure: (@MainActor (BakeNativeRootView) -> Void)?
  ) {
    self.bundleDir = bundleDir
    self.initialProps = initialProps
    self.screen = screen
    self.params = params
    self.deferHermes = deferHermes
    self.configure = configure
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) unused") }

  deinit {
    MainActor.assumeIsolated { rootView.destroy() }
  }

  override func loadView() {
    view = rootView
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    rootView.initialProps = initialProps
    rootView.installScreenStack(in: self)
    configure?(rootView)
  }

  override func viewSafeAreaInsetsDidChange() {
    super.viewSafeAreaInsetsDidChange()
    rootView.setSafeAreaInsets(view.safeAreaInsets)
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    guard !didLoadBundle, rootView.bounds.width > 0, rootView.bounds.height > 0 else { return }
    didLoadBundle = true
    rootView.loadBundle(
      at: bundleDir,
      screen: screen,
      params: params,
      initialSize: rootView.bounds.size,
      deferHermes: deferHermes
    )
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if isMovingFromParent || isBeingDismissed {
      rootView.destroy()
    }
  }
}

private struct ${product}RootRepresentable: UIViewRepresentable {
  let fitsContent: Bool
  let initialProps: [String: Any]?
  let screen: String?
  let params: [String: String]?
  let deferHermes: Bool
  let configure: (@MainActor (BakeNativeRootView) -> Void)?
  @Binding var measuredHeight: CGFloat

  func makeUIView(context: Context) -> BakeNativeRootView {
    let rootView = BakeNativeRootView()
    rootView.fitsContent = fitsContent
    rootView.initialProps = initialProps
    configure?(rootView)
    if fitsContent {
      let existingHeight = rootView.onContentHeight
      rootView.onContentHeight = { h in
        existingHeight?(h)
        guard h > 1 else { return }
        DispatchQueue.main.async {
          if abs(measuredHeight - h) > 0.5 {
            measuredHeight = h
          }
        }
      }
    }
    let width = max(320, UIScreen.main.bounds.width)
    let height: CGFloat = fitsContent ? 320 : max(400, UIScreen.main.bounds.height)
    rootView.loadBundle(
      at: ${product}.activeBundleDirectory,
      screen: screen,
      params: params,
      initialSize: CGSize(width: width, height: height),
      deferHermes: deferHermes
    )
    return rootView
  }

  func updateUIView(_ uiView: BakeNativeRootView, context: Context) {}

  static func dismantleUIView(_ uiView: BakeNativeRootView, coordinator: ()) {
    uiView.destroy()
  }
}

/// SwiftUI view for ${product}. Set \`fitsContent: true\` to embed inline inside a SwiftUI \`List\` or \`ScrollView\`.
public struct ${product}View: View {
  public let fitsContent: Bool
  public let initialProps: [String: Any]?
  public let screen: String?
  public let params: [String: String]?
  public let deferHermes: Bool
  public let configure: (@MainActor (BakeNativeRootView) -> Void)?
  @State private var measuredHeight: CGFloat = 1

  public init(
    fitsContent: Bool = false,
    initialProps: [String: Any]? = nil,
    screen: String? = nil,
    params: [String: String]? = nil,
    deferHermes: Bool = true,
    configure: (@MainActor (BakeNativeRootView) -> Void)? = nil
  ) {
    self.fitsContent = fitsContent
    self.initialProps = initialProps
    self.screen = screen
    self.params = params
    self.deferHermes = deferHermes
    self.configure = configure
  }

  public var body: some View {
    if fitsContent {
      ${product}RootRepresentable(
        fitsContent: true,
        initialProps: initialProps,
        screen: screen,
        params: params,
        deferHermes: deferHermes,
        configure: configure,
        measuredHeight: $measuredHeight
      )
      .frame(height: max(1, measuredHeight))
    } else {
      ${product}RootRepresentable(
        fitsContent: false,
        initialProps: initialProps,
        screen: screen,
        params: params,
        deferHermes: deferHermes,
        configure: configure,
        measuredHeight: $measuredHeight
      )
    }
  }
}
`;
}

/** The generated entry point: one line in the host app shows the screen (or inline view). */
export function appEntrySwift(
  product: string,
  os: string,
  { runtimeImport = true }: { runtimeImport?: boolean; moduleClasses?: string[]; viewClasses?: string[] } = {},
): string {
  if (os !== 'ios') {
    throw new Error(`bake package spm only generates iOS entry points (received ${os})`);
  }
  return iosFeatureEntrySwift(product, {
    command: 'bake package spm',
    runtimeImport,
    includePackageManifest: false,
  });
}

/** Files of a built target directory that go into the framework (`BakeNativeApp/`). */
export const BUNDLE_FILES = [
  'app.hbc',
  'app.css',
  'app.baked',
  'manifest.json',
  'THIRD_PARTY_NOTICES.txt',
  'THIRD_PARTY_NOTICES.json',
];

/**
 * The third-party notices the runtime xcframework's `slices` carry (THIRD_PARTY_NOTICES.json in
 * each framework's resources, written by tools/build-xcframework): [{ slice, framework, file }].
 * Throws when a slice has none (a runtime built before the notices).
 */
export function runtimeNoticeFiles(xcframework: string, slices: string[]) {
  return slices.map((slice) => {
    const dir = xcframeworkSlice(xcframework, slice);
    const framework = readdirSync(dir).find((f) => f.endsWith('.framework'));
    const file =
      framework &&
      [
        join(dir, framework, 'Resources/THIRD_PARTY_NOTICES.json'),
        join(dir, framework, 'THIRD_PARTY_NOTICES.json'),
      ].find((f) => existsSync(f));
    if (!file)
      throw new Error(
        `${xcframework} (${slice}) carries no THIRD_PARTY_NOTICES.json: rebuild the runtime with this BakeNative (tools/build-xcframework) or reinstall bake-native`,
      );
    return { slice, framework, file };
  });
}

export function copyBundleFiles(bundleDir: string, resources: string) {
  const manifest = join(bundleDir, 'manifest.json');
  const files = new Set(BUNDLE_FILES.filter((file) => existsSync(join(bundleDir, file))));
  if (existsSync(join(bundleDir, 'frame.baked'))) files.add('frame.baked');
  if (existsSync(manifest)) {
    const parsed = JSON.parse(readFileSync(manifest, 'utf8'));
    for (const { file } of Object.values<any>(parsed.frames ?? {})) {
      if (!/^(?:app|frame)(?:\.[a-zA-Z0-9-]+)?\.baked$/.test(file))
        throw new Error(`Invalid locale frame in ${manifest}: ${file}`);
      files.add(file);
    }
    for (const chunk of Array.isArray(parsed.chunks) ? parsed.chunks : []) {
      if (
        typeof chunk !== 'string' ||
        !/^chunks\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.hbc$/.test(chunk) ||
        chunk.split('/').some((seg) => seg === '.' || seg === '..')
      ) {
        throw new Error(`Invalid lazy chunk in ${manifest}: ${chunk}`);
      }
      if (existsSync(join(bundleDir, chunk))) files.add(chunk);
    }
  }
  const screens = join(bundleDir, 'frames');
  if (existsSync(screens)) {
    for (const name of readdirSync(screens)) if (name.endsWith('.baked')) files.add(`frames/${name}`);
  }
  for (const file of files) {
    const dest = join(resources, file);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(join(bundleDir, file), dest);
  }
}

/**
 * <Product>.xcframework for one `bake` target (ios: device + simulator; mac): the bundle in
 * `bundleDir` as resources + the generated entry point, linked against the runtime
 * (`runtime` = BakeNative.xcframework) or, with `embedRuntime`, compiled together with it.
 */
export async function buildAppXCFramework({
  product,
  target,
  bundleDir,
  runtime,
  embedRuntime,
  work,
  outDir,
  version,
  modules = [],
  views = [],
}: any) {
  const os = target;
  const resources = join(work, 'BakeNativeApp');
  rmSync(resources, { recursive: true, force: true });
  mkdirSync(resources, { recursive: true });
  copyBundleFiles(bundleDir, resources);
  // Image assets (`asset://<file>`), next to app.hbc.
  if (existsSync(join(bundleDir, 'assets')))
    cpSync(join(bundleDir, 'assets'), join(resources, 'assets'), { recursive: true });
  // @font-face files (fonts/<name>-<hash>.<ext>), next to app.hbc: the root registers them before the first frame.
  if (existsSync(join(bundleDir, 'fonts')))
    cpSync(join(bundleDir, 'fonts'), join(resources, 'fonts'), { recursive: true });
  if (!existsSync(join(resources, 'app.hbc')))
    throw new Error(`${bundleDir}/app.hbc is missing (hermesc did not run?)`);
  const firstParty = firstPartySources(os, modules);
  if (views.length && !embedRuntime) {
    // The view's JSI glue (C++) calls the core's C ABI and JSI, which the runtime framework links
    // hidden: build it into one framework with the runtime.
    throw new Error(
      `native views (${views.join(', ')}) need --embed-runtime for now: the runtime framework does not export the C ABI their JSI glue calls`,
    );
  }
  const nativeViews = viewSources(os, views, join(work, 'views'));
  const entry = join(work, `${product}.swift`);
  writeFileSync(
    entry,
    appEntrySwift(product, os, {
      runtimeImport: !embedRuntime,
      moduleClasses: firstParty.classes,
      viewClasses: nativeViews.classes,
    }),
  );

  const frameworks = await Promise.all(
    TARGET_SLICES[target].map(async (slice) => {
      const common = {
        module: product,
        slice,
        resources,
        resourcesName: 'BakeNativeApp',
        bundleId: `com.bakenative.app.${product}`,
        version,
        work: join(work, 'build', slice),
        out: join(work, 'frameworks', slice),
      };
      if (embedRuntime) {
        const spec = await embedRuntime(slice, product, join(work, 'stage', slice)); // runtime sources staged as module <product>
        return (
          await buildFramework({
            ...common,
            ...spec,
            swift: [...spec.swift, ...firstParty.swift, ...nativeViews.swift, entry],
            cxx: [...spec.cxx, ...nativeViews.cxx],
            includes: [...spec.includes, ...nativeViews.includes],
            swiftFlags: [...(spec.swiftFlags ?? []), ...nativeViews.swiftFlags],
          })
        ).framework;
      }
      return (
        await buildFramework({
          ...common,
          swift: [...firstParty.swift, entry],
          frameworkPaths: [xcframeworkSlice(runtime, slice)],
          frameworks: [RUNTIME_MODULE[os]],
        })
      ).framework;
    }),
  );
  return createXCFramework(frameworks, join(outDir, `${product}.xcframework`));
}

/**
 * dist/<target>-spm/Package.swift: one library product `<Product>` = the binaries in `names`
 * (`<Product>` + `BakeNative`, or `<Product>` alone with the runtime embedded). With `remote`
 * ({ baseURL, checksums }) the binaries are zips at `<baseURL>/<name>.xcframework.zip`.
 */
export function packageSwift({
  product,
  target,
  names,
  remote,
}: {
  product: string;
  target: string;
  names: string[];
  remote?: { baseURL: string; checksums: Record<string, string> };
}): string {
  const platform = target === 'ios' ? `.iOS("${IOS_MIN}")` : `.macOS("${MACOS_MIN}")`;
  const bin = (name: string) =>
    remote
      ? `.binaryTarget(\n      name: "${name}",\n      url: "${remote.baseURL}/${name}.xcframework.zip",\n      checksum: "${remote.checksums[name]}"\n    )`
      : `.binaryTarget(name: "${name}", path: "${name}.xcframework")`;
  return `// swift-tools-version: 5.9
// Generated by \`bake package spm\`. Add this package to a host app and \`import ${product}\`.
import PackageDescription

let package = Package(
  name: "${product}",
  platforms: [${platform}],
  products: [
    .library(name: "${product}", targets: [${names.map((n) => `"${n}"`).join(', ')}]),
  ],
  targets: [
${names.map((n) => `    ${bin(n)},`).join('\n')}
  ]
)
`;
}

// ---------------------------------------------------------------- native views

/**
 * The sources of the native views `names` (manifest.json `requires.views`) for an app framework
 * built with the runtime in it: per view the generated Swift base + its interop entry, the
 * implementation (native-support.json `views.<Name>.build.apple.sources`) and the generated C++
 * JSI glue, staged into one module. The module is compiled with C++ interop for the glue's
 * `internal import`; `-disable-cxx-interop-requirement-at-import` keeps it importable from plain
 * Swift (the app), as the SwiftPM targets do (docs/design/native-views.md §6).
 */
export function viewSources(
  os: string,
  names: string[],
  dir: string,
): { swift: string[]; cxx: string[]; includes: string[]; classes: string[]; swiftFlags: string[] } {
  if (!names.length) return { swift: [], cxx: [], includes: [], classes: [], swiftFlags: [] };
  const repoRoot = resolve(packageRoot, '../..');
  const support: Record<string, any> =
    JSON.parse(readFileSync(join(coreSource, 'native-support.json'), 'utf8')).views ?? {};
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'include'), { recursive: true });
  const swift: string[] = [],
    cxx: string[] = [],
    classes: string[] = [],
    maps: string[] = [],
    headers: string[] = [];
  for (const name of [...new Set(names)].sort()) {
    const unit = support[name]?.build?.apple;
    if (!unit || !(support[name].targets ?? []).includes(os))
      throw new Error(`the ${name} view has no ${os} implementation (native-support.json views.${name})`);
    const generated = join(coreSource, 'views/generated/apple');
    const files = [
      ...listFiles(join(generated, `${name}ViewSpec`), '.swift'),
      ...listFiles(join(repoRoot, unit.sources), '.swift'),
    ];
    for (const file of files) {
      const staged = join(dir, basename(file));
      // One module: the view modules' imports are this module (the runtime is merged into it too).
      const text = readFileSync(file, 'utf8').replace(
        /^([ \t]*)import[ \t]+(BakeNativeNativeViews|BakeNativeApple|BakeNativeCore|BakeNativeViewVideoSpec|BakeNative\w+ViewSpec|BakeNativeView\w+Spec)[ \t]*$/gm,
        '$1// (merged into this module)',
      );
      writeFileSync(staged, text);
      swift.push(staged);
    }
    cxx.push(...listFiles(join(generated, `${name}ViewJSI`), '.cpp'));
    headers.push(join(generated, `${name}ViewJSI/include`));
    maps.push(
      `module ${name}ViewJSI {\n  header "${join(generated, `${name}ViewJSI/include/${name}ViewJSIApple.h`)}"\n  requires cplusplus\n  export *\n}\n`,
    );
    classes.push(unit.class);
  }
  writeFileSync(join(dir, 'include/module.modulemap'), maps.join(''));
  return {
    swift,
    cxx,
    classes,
    includes: [
      join(dir, 'include'),
      ...headers,
      join(repoRoot, 'native/hermes/BakeNativeJSI/include'),
      join(repoRoot, 'native/hermes/artifacts/include'),
      join(repoRoot, 'native/rust/apple/Sources/CBakeNativeRust/include'),
    ],
    swiftFlags: ['-cxx-interoperability-mode=default', '-Xfrontend', '-disable-cxx-interop-requirement-at-import'],
  };
}

// ---------------------------------------------------------------- first-party modules

/**
 * The Swift sources and classes of the first-party modules `names` (manifest.json
 * `requires.modules`) for an app framework or package: they compile into its module, so a
 * framework holds exactly the modules its bundle uses (their files import the runtime module
 * only when it is a separate one).
 */
export function firstPartySources(target: string, names: string[]): { swift: string[]; classes: string[] } {
  const units = moduleUnits(target, names);
  const repoRoot = resolve(packageRoot, '../..');
  const missing = units.find((u: any) => !existsSync(join(repoRoot, u.unit.sources)));
  if (missing)
    throw new Error(
      `the ${missing.name} module's sources (${missing.unit.sources}) are not here: build app frameworks and packages from an BakeNative checkout`,
    );
  return {
    swift: units.flatMap((u: any) => listFiles(join(repoRoot, u.unit.sources), '.swift')),
    classes: units.map((u: any) => u.unit.class),
  };
}

// ---------------------------------------------------------------- app packages

/**
 * The generated entry point of an app package (`bake package ios`): exposes full-screen
 * (`makeViewController`), inline (`makeView(fitsContent: true)`), SwiftUI (`<Product>View`), and
 * OTA bundle switching (`use(update:)`), backed by `BakeNativeRootView`.
 */
export function packageEntrySwift(product: string, _moduleClasses: string[] = []): string {
  return iosFeatureEntrySwift(product, {
    command: 'bake package ios',
    runtimeImport: true,
    includePackageManifest: true,
  });
}

/**
 * The app's module sources, staged against the runtime module (`import BakeNativeKit`), with the
 * contracts generated from its specs (`specs`: parsed native/<name>/<Name>.native.ts).
 */
function stageModuleSources(
  modulesDir: string | undefined,
  dir: string,
  specs: any[] = [],
): { swift: string[]; classes: string[] } {
  if (!modulesDir || !existsSync(modulesDir)) return { swift: [], classes: [] };
  mkdirSync(dir, { recursive: true });
  const swift: string[] = [];
  const classes: string[] = [];
  for (const spec of specs) {
    const staged = join(dir, `${spec.name}Spec.swift`);
    writeFileSync(staged, swiftSpec(spec, { source: `${spec.name}.native.ts`, imports: ['BakeNativeKit'] }));
    swift.push(staged);
  }
  const contracts = specs.map((s) => `${s.name}Spec`).join('|') || '(?!)';
  for (const file of listFiles(modulesDir, '.swift')) {
    if (/Tests?\.swift$/.test(file)) continue; // module tests run in the host's test target
    const text = readFileSync(file, 'utf8');
    const conforms = new RegExp(
      `^\\s*(?:public\\s+)?(?:final\\s+)?class\\s+(\\w+)\\s*:\\s*(?:[\\w.]+\\s*,\\s*)*(?:BakeNativeModule|${contracts})\\b`,
      'gm',
    );
    for (const m of text.matchAll(conforms)) classes.push(m[1]);
    const staged = join(dir, basename(file));
    writeFileSync(
      staged,
      text.replace(/^([ \t]*)import[ \t]+(BakeNativeCore|BakeNativeApple)[ \t]*$/gm, '$1import BakeNativeKit'),
    );
    swift.push(staged);
  }
  return { swift, classes: classes.sort() };
}

/**
 * `bake package`: <Product>.xcframework, a STATIC framework per slice with the app's own native
 * modules + the generated entry point, compiled against (not containing) the runtime, and its
 * resources in `BakeNativeApp/`: the bundle files, `assets/`, BakeNativePackage.json (`manifest`).
 */
export async function buildPackageXCFramework({
  product,
  target,
  bundleDir,
  runtime,
  manifest,
  modulesDir,
  specs = [],
  assetsDir,
  work,
  outDir,
  version,
  modules = [],
}: any) {
  if (target !== 'ios') throw new Error(`packages for ${target} are not built yet`);
  rmSync(work, { recursive: true, force: true });
  const resources = join(work, 'BakeNativeApp');
  mkdirSync(resources, { recursive: true });
  copyBundleFiles(bundleDir, resources);
  if (!existsSync(join(resources, 'app.hbc')))
    throw new Error(`${bundleDir}/app.hbc is missing (hermesc did not run?)`);
  if (assetsDir) cpSync(assetsDir, join(resources, 'assets'), { recursive: true });
  // Image assets of the bundle (`asset://<file>`), next to app.hbc.
  if (existsSync(join(bundleDir, 'assets')))
    cpSync(join(bundleDir, 'assets'), join(resources, 'assets'), { recursive: true });
  // @font-face files (fonts/<name>-<hash>.<ext>), next to app.hbc: the root registers them before the first frame.
  if (existsSync(join(bundleDir, 'fonts')))
    cpSync(join(bundleDir, 'fonts'), join(resources, 'fonts'), { recursive: true });
  writeFileSync(join(resources, 'BakeNativePackage.json'), JSON.stringify(manifest, null, 2) + '\n');
  const own = stageModuleSources(modulesDir, join(work, 'modules'), specs);
  // The first-party modules the bundle uses, compiled into the package (provides.modules).
  const firstParty = firstPartySources(target, modules);
  const entry = join(work, `${product}.swift`);
  writeFileSync(entry, packageEntrySwift(product, [...own.classes, ...firstParty.classes]));
  const frameworks = await Promise.all(
    TARGET_SLICES[target].map(
      async (slice) =>
        (
          await buildFramework({
            module: product,
            slice,
            swift: [entry, ...own.swift, ...firstParty.swift],
            isStatic: true,
            frameworkPaths: [xcframeworkSlice(runtime, slice)],
            frameworks: [RUNTIME_MODULE[target]],
            resources,
            resourcesName: 'BakeNativeApp',
            bundleId: manifest.id,
            version,
            work: join(work, 'build', slice),
            out: join(work, 'frameworks', slice),
          })
        ).framework,
    ),
  );
  return createXCFramework(frameworks, join(outDir, `${product}.xcframework`));
}
