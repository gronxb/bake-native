// The Intl library of an Android feature package (`bake package android`): FormatJS' `Intl` APIs that the
// bundle uses, compiled for every phone ABI into `jni/<abi>/lib<prefix>_intl.so` of the AAR. The host app builds
// nothing. Each feature has its own file name, which its bundle tells the runtime's loader, so two features
// in one app do not share a library. The C++ runtime is linked statically and only two symbols are exported.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ANDROID_ABIS, ANDROID_MIN_SDK } from '@bake-native/codegen';
import { INTL_INSTEAD, intlInstaller, intlSdk, intlSources, type IntlLink, type IntlPlan } from '@bake-native/compiler';
import type { IntlUse } from './build-checks.ts';
import { INTL_EXPORTS, intlLibraryFiles, intlLibraryName } from './intl-library-files.ts';
import { intlPlaces } from './missing-intl-library.ts';
import { androidSdk } from './mobile-android.ts';
import { ASSETS, assetComponent, canonicalLicense, placedAt, REQUIRED, type NoticeComponent } from './notices.ts';
import type { PackageConfig } from './package.ts';
import { cliRoot } from './package-root.ts';
import { ANDROID_RUNTIME } from './third-party.ts';
import { run } from './xcframework.ts';

/** What the bundle needs, with the library's name when it is built for an Android feature package. */
export function featureIntl(
  intl: IntlPlan | undefined,
  target: string,
  packages?: Record<string, PackageConfig>,
): IntlPlan | undefined {
  const feature = target === 'android' && packages?.android;
  return intl && feature ? { ...intl, library: intlLibraryName(feature.android) } : intl;
}

/**
 * `bake build --target android` does not know a feature's name, so its bundle cannot name the feature's library,
 * and the APIs are missing in the host app. A project that declares a package (`bakenative.package`) is told so
 * by an error. Any other project may be an app of its own or a feature that is named on the command line only:
 * it gets a warning, which this returns.
 */
export function unnamedIntl(
  intl: IntlPlan | undefined,
  { target, command, packaged }: { target: string; command?: string; packaged: boolean },
): string | null {
  if (!intl || intl.library || target !== 'android' || command !== 'build') return null;
  const apis = intl.apis.map((api) => `Intl.${api}`).join(', ');
  const fix =
    '`bake package android` and the same package name, ship dist/android, and run `bake release check` against the AAR you shipped.';
  if (packaged)
    throw new Error(
      `${apis}: \`bake build\` cannot build this feature for Android, because the bundle would not name the Intl library in the feature's AAR and the APIs would be missing. Build it with ${fix}`,
    );
  return `${apis}: this bundle does not name an Intl library. In your own app with the published runtime, and in an update of a feature package, the APIs are undefined. Build a feature with ${fix}`;
}

/** The folder of the pinned NDK. Without it the build stops, and says which code needs it and how to go on. */
export function androidNdk(apis: string[], uses: IntlUse[] = [], env: NodeJS.ProcessEnv = process.env): string {
  const version = ANDROID_RUNTIME.ndkPinned;
  const folders = [env.ANDROID_NDK_ROOT, env.ANDROID_NDK_HOME, join(androidSdk(env), 'ndk', version)];
  const revision = (dir: string) => {
    const file = join(dir, 'source.properties');
    return existsSync(file) ? /^Pkg\.Revision\s*=\s*(\S+)/m.exec(readFileSync(file, 'utf8'))?.[1] : undefined;
  };
  const found = folders.find((dir) => dir && revision(dir) === version);
  if (found) return found;
  throw new Error(
    `${apis.map((api) => `Intl.${api}${intlPlaces(api, uses)}`).join(', ')} needs a C++ library in the Android package, ` +
      `and the Android NDK ${version} that compiles it is not installed. Run sdkmanager "ndk;${version}", or set ` +
      `ANDROID_NDK_ROOT to that version. To build without it, take these names out of \`intl\` in bake.config.ts and replace each use. ` +
      apis.map((api) => `Intl.${api}: ${INTL_INSTEAD[api]}`).join('. '),
  );
}

/**
 * What a build with `intl` needs, before the long part of it: first the npm package, because nobody should install a
 * compiler for a library that cannot be downloaded; then the compiler of a feature's own library.
 */
export async function intlTools(
  {
    root,
    target,
    plan,
    uses,
    env,
  }: { root: string; target: string; plan: IntlPlan; uses?: IntlUse[]; env?: NodeJS.ProcessEnv },
  link = intlSdk,
): Promise<IntlLink> {
  const sdk = await link(root, target, plan);
  if (plan.library) androidNdk(plan.apis, uses, env);
  return sdk;
}

/** The NDK's clang++. It is in a folder named after the build machine, beside files such as macOS' `.DS_Store`. */
export function ndkCompiler(ndk: string): string {
  const prebuilt = join(ndk, 'toolchains/llvm/prebuilt');
  const compiler = (existsSync(prebuilt) ? readdirSync(prebuilt) : [])
    .flatMap((host) => ['clang++', 'clang++.exe'].map((name) => join(prebuilt, host, 'bin', name)))
    .find((file) => existsSync(file));
  if (compiler) return compiler;
  throw new Error(
    `The Android NDK in ${ndk} has no compiler: there is no bin/clang++ in toolchains/llvm/prebuilt. ` +
      `Install it again with sdkmanager "ndk;${ANDROID_RUNTIME.ndkPinned}"`,
  );
}

/** Arguments of the NDK's clang++ for one ABI. */
export function androidIntlClangArgs({
  clang,
  rust,
  sdk,
  install,
  adapters,
  exportsMap,
  out,
  file,
}: {
  /** The ABI's clang target and its folder of FormatJS' library. */
  clang: string;
  rust: string;
  sdk: string;
  install: string;
  adapters: string[];
  exportsMap: string;
  out: string;
  file: string;
}): string[] {
  return [
    `--target=${clang}${ANDROID_MIN_SDK}`,
    '-std=c++20',
    '-O2',
    '-fPIC',
    '-shared',
    '-ffunction-sections',
    '-fdata-sections',
    '-fvisibility=hidden',
    '-DJSI_EXPORT=',
    ...[join(sdk, 'include'), ...intlLibraryFiles.include].flatMap((dir) => ['-I', dir]),
    install,
    ...adapters.map((name) => join(sdk, 'src', name)),
    intlLibraryFiles.source,
    join(sdk, 'lib', rust, 'libformatjs_intl_hermes.a'),
    // Its own C++ runtime: a released host has no libc++_shared.so, and another library's copy is not ours to use.
    '-static-libstdc++',
    `-Wl,-soname,${file}`,
    `-Wl,--version-script,${exportsMap}`,
    '-Wl,--gc-sections',
    '-Wl,--no-undefined',
    // 16 KB pages (Android 15+ devices) and 4 KB both load an ELF aligned to 16 KB.
    '-Wl,-z,max-page-size=16384',
    '-Wl,-s',
    '-ldl',
    '-lm',
    '-o',
    out,
  ];
}

/** Compiles the feature's Intl library for every phone ABI: `jni/<abi>/<file>` of the AAR and its bytes. */
export async function buildAndroidIntlLibraries(
  { root, plan, uses, env }: { root: string; plan: IntlPlan; uses?: IntlUse[]; env?: NodeJS.ProcessEnv },
  { link = intlSdk, exec = run }: { link?: typeof intlSdk; exec?: typeof run } = {},
): Promise<Record<string, Buffer>> {
  const file = plan.library!;
  const ndk = androidNdk(plan.apis, uses, env);
  const compiler = ndkCompiler(ndk);
  const intl = await link(root, 'android', plan);
  const abis = ANDROID_ABIS.filter(({ abi }) => ANDROID_RUNTIME.abis.includes(abi));
  const lacking = abis.filter(({ rust }) => !existsSync(join(intl.sdk, 'lib', rust, 'libformatjs_intl_hermes.a')));
  if (lacking.length)
    throw new Error(`FormatJS ${intl.version} has no library for ${lacking.map(({ abi }) => abi).join(', ')}`);

  const work = join(root, '.bake/package/android-intl');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const install = join(work, 'intl.cpp');
  const exportsMap = join(work, 'exports.map');
  writeFileSync(install, intlInstaller(intl, { library: true }));
  writeFileSync(exportsMap, `{ global: ${INTL_EXPORTS.map((name) => `${name};`).join(' ')} local: *; };\n`);
  const built = await Promise.all(
    abis.map(async ({ abi, clang, rust }) => {
      const out = join(work, abi, file);
      mkdirSync(join(work, abi));
      const adapters = intlSources(plan);
      await exec(
        compiler,
        androidIntlClangArgs({ clang, rust, sdk: intl.sdk, install, adapters, exportsMap, out, file }),
      );
      return [`jni/${abi}/${file}`, readFileSync(out)] as const;
    }),
  );
  return Object.fromEntries(built);
}

/** The notices of what the `Intl` APIs bring. In a feature package that includes what its library links statically. */
export function intlNotices(formatjs: NoticeComponent[], target: string, library?: string): NoticeComponent[] {
  if (!library) return placedAt(formatjs, `the ${target} host`);
  const jsi = ASSETS['bake-native'].map((asset) => assetComponent(asset, cliRoot));
  const libcxx: NoticeComponent = {
    name: REQUIRED.libcxx,
    version: `(Android NDK ${ANDROID_RUNTIME.ndkPinned})`,
    license: 'Apache-2.0 WITH LLVM-exception',
    url: 'https://libcxx.llvm.org',
    where: [],
    texts: [canonicalLicense('llvm')],
  };
  return placedAt([...formatjs, ...jsi, libcxx], `jni/<abi>/${library}`);
}
