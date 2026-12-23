// Dynamic FormatJS desktop Intl library builder (`libbakeapp-intl.dylib` / `bakeapp-intl.dll`).
// Compiles the bundle's FormatJS C++ installer + selected adapters into a small shared library
// loaded dynamically by prebuilt `bakenative-app`, avoiding a full Cargo/GPUI rebuild.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { intlInstaller, intlSdk, intlSources, type IntlPlan } from '@bake-native/compiler';
import type { DesktopTarget } from './desktop-host-plan.ts';
import type { PluginToolRunner } from './desktop-plugin-build.ts';
import { intlLibraryFiles } from './intl-library-files.ts';
import { execTool } from './tool-run.ts';

export const MAC_DESKTOP_INTL_FILE = 'libbakeapp-intl.dylib';
export const WINDOWS_DESKTOP_INTL_FILE = 'bakeapp-intl.dll';

/** The names the host looks up in the library. */
const INTL_LIBRARY_EXPORTS = ['bake_app_install_intl', 'bake_app_intl_jsi'];
/** The JSI files change only together with the version one of these names. */
const INTL_LIBRARY_HEADERS = ['bake_intl_library.h', 'bake_jsi_version.h'].map((file) =>
  join(intlLibraryFiles.include[0]!, file),
);

export interface DesktopIntlBuildResult {
  libPath: string;
  fileName: string;
  noticesPath: string;
  fingerprint: string;
  cached: boolean;
}

/** Whether an app's Intl library can be built for the prebuilt host of `target` on this architecture. */
export const desktopIntlLibrary = (target: DesktopTarget, arch: string = process.arch): boolean =>
  target === 'mac' && arch === 'arm64';

/** Build `xcrun clang++` arguments for compiling `libbakeapp-intl.dylib` on macOS (arm64). */
export function macIntlClangArgs({
  arch = 'arm64',
  minOs = '14.0',
  sdkDir,
  sources,
  outPath,
}: {
  arch?: string;
  minOs?: string;
  sdkDir: string;
  sources: readonly string[];
  outPath: string;
}): string[] {
  if (arch !== 'arm64') {
    throw new Error(`Dynamic FormatJS macOS Intl library requires arm64 (got ${arch}).`);
  }
  return [
    '--sdk',
    'macosx',
    'clang++',
    '-std=c++17',
    '-O2',
    '-fPIC',
    '-shared',
    '-arch',
    'arm64',
    `-mmacosx-version-min=${minOs}`,
    // The library has its own jsi.cpp and shows the host two names only: a released host exports none
    // to it, and nothing of its JSI or C++ templates may be shared with the host's.
    '-fvisibility=hidden',
    '-DJSI_EXPORT=',
    ...INTL_LIBRARY_EXPORTS.map((name) => `-Wl,-exported_symbol,_${name}`),
    '-Wl,-dead_strip',
    ...intlLibraryFiles.include.flatMap((dir) => ['-I', dir]),
    '-I',
    join(sdkDir, 'include'),
    '-I',
    join(sdkDir, 'src'),
    ...sources,
    intlLibraryFiles.source,
    join(sdkDir, 'lib/aarch64-apple-darwin/libformatjs_intl_hermes.a'),
    '-lresolv',
    '-Wl,-install_name',
    `-Wl,@rpath/${MAC_DESKTOP_INTL_FILE}`,
    '-o',
    outPath,
  ];
}

/**
 * Compile (or reuse from cache) `libbakeapp-intl.dylib` for macOS prebuilt `bakenative-app`
 * without recompiling GPUI or Hermes.
 */
export async function buildDesktopIntlPlugin({
  root,
  target,
  plan,
  minOs = '14.0',
  arch = process.arch,
  env = process.env,
  runTool = (cmd, args, opts) => execTool(cmd, args, opts),
}: {
  root: string;
  target: DesktopTarget;
  plan: IntlPlan;
  minOs?: string;
  arch?: string;
  env?: NodeJS.ProcessEnv;
  runTool?: PluginToolRunner;
}): Promise<DesktopIntlBuildResult> {
  if (target !== 'mac') {
    throw new Error('Dynamic FormatJS desktop Intl library compilation is currently supported on macOS.');
  }
  const link = await intlSdk(root, target, plan);
  const installCpp = intlInstaller(link, { library: true });
  const adapters = intlSources(plan);
  const intlDir = join(root, '.bake/native', target, 'plugin-intl');
  const libPath = join(intlDir, MAC_DESKTOP_INTL_FILE);
  const noticesPath = join(intlDir, 'FormatJS_NOTICES.html');
  const stampPath = join(intlDir, '.fingerprint');

  const hash = createHash('sha256')
    .update(`bake-desktop-intl-v2\0${target}\0${arch}\0${minOs}\0${link.sdk}\0`)
    .update(adapters.join('\0'))
    .update('\0')
    .update(installCpp)
    .update('\0')
    .update(INTL_LIBRARY_HEADERS.map((file) => readFileSync(file, 'utf8')).join('\0'))
    .digest('hex');

  if (
    existsSync(libPath) &&
    existsSync(noticesPath) &&
    existsSync(stampPath) &&
    readFileSync(stampPath, 'utf8').trim() === hash
  ) {
    return { libPath, fileName: MAC_DESKTOP_INTL_FILE, noticesPath, fingerprint: hash, cached: true };
  }

  mkdirSync(intlDir, { recursive: true });
  const installPath = join(intlDir, 'install.cpp');
  writeFileSync(installPath, installCpp, 'utf8');
  writeFileSync(noticesPath, readFileSync(join(link.sdk, 'THIRD_PARTY_NOTICES.html')));

  const sources = [installPath, ...adapters.map((f) => join(link.sdk, 'src', f))];
  const args = macIntlClangArgs({ arch, minOs, sdkDir: link.sdk, sources, outPath: libPath });
  runTool('xcrun', args, { cwd: intlDir, env, timeoutSec: 300 });
  if (!existsSync(libPath)) {
    throw new Error(`FormatJS Intl compilation finished without producing ${libPath}.`);
  }
  writeFileSync(stampPath, hash + '\n', 'utf8');

  return { libPath, fileName: MAC_DESKTOP_INTL_FILE, noticesPath, fingerprint: hash, cached: false };
}
