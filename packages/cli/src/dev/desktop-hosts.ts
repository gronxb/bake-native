import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { packagedTool } from '../compat.js';
import { WINDOWS_DESKTOP_INTL_FILE } from '../desktop-intl-build.ts';
import { WINDOWS_DESKTOP_PLUGIN_FILE } from '../desktop-plugin-build.ts';
import { repo } from '../toolchain.js';

export interface DesktopHostStat {
  size: number;
  mtimeMs: number;
}

export interface DesktopHostFsDeps {
  existsSync?: (path: string) => boolean;
  mkdirSync?: (path: string, options?: { recursive?: boolean }) => void;
  readFileUtf8?: (path: string) => string;
  readFileBytes?: (path: string) => Buffer;
  statSync?: (path: string) => DesktopHostStat;
  copyFileSync?: (src: string, dest: string) => void;
}

export interface DesktopHostDeps {
  env?: Record<string, string | undefined>;
  repoRoot?: string;
  packagedTool?: (name: string) => string | undefined;
  fs?: DesktopHostFsDeps;
}

/** Extracts `CFBundleExecutable` from an `Info.plist` string, defaulting to the `.app` bundle basename. */
export function extractMacAppExecutableName(plistXml: string | null, appPath: string): string {
  const exe = plistXml?.match(/<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/)?.[1];
  return exe ?? basename(appPath, '.app');
}

/** Whether a Windows host image requires `dllName` (a host linking the bridge statically only imports `hermesvm.dll`). */
export function needsHermesBridgeDll(image: Buffer, dllName: string): boolean {
  if (dllName === 'hermesvm.dll') return true;
  if (!image.includes(dllName) && image.includes('hermesvm.dll')) return false;
  return true;
}

/** In a source checkout, ignore a packaged tool binary living inside `repo/packages` staging directories. */
export function isCheckoutStagingPackagedTool(binPath: string, checkout: boolean, repoRoot: string): boolean {
  const packagesPrefix = resolve(repoRoot, 'packages') + sep;
  return checkout && resolve(binPath).toLowerCase().startsWith(packagesPrefix.toLowerCase());
}

/** Whether a staged sibling DLL needs to be copied (missing, size mismatch, or optional newer mtime). */
export function shouldCopyStagedFile(
  src: { size: number; mtimeMs: number },
  dest: { size: number; mtimeMs: number } | null,
  compareMtime = false,
): boolean {
  if (!dest) return true;
  if (dest.size !== src.size) return true;
  if (compareMtime && dest.mtimeMs < src.mtimeMs) return true;
  return false;
}

/** The host exe and the Hermes DLLs it loads, copied under .bake/dev-host (cargo can rebuild the original while it runs). */
export function windowsHost(opts: { root: string; host?: string }, deps: DesktopHostDeps = {}): string {
  const env = deps.env ?? process.env;
  const repoRoot = deps.repoRoot ?? repo;
  const resolvePackaged = deps.packagedTool ?? packagedTool;
  const exists = deps.fs?.existsSync ?? existsSync;
  const mkdir = deps.fs?.mkdirSync ?? mkdirSync;
  const readBytes = deps.fs?.readFileBytes ?? ((p: string) => readFileSync(p));
  const stat = deps.fs?.statSync ?? statSync;
  const copyFile = deps.fs?.copyFileSync ?? copyFileSync;

  // An npm install brings bakenative-app.exe in @bake-native/toolchain-win32-x64. In a source checkout its
  // own build (`pnpm windows -- --no-run`) comes first, so bake dev runs the host being edited.
  const checkout = exists(join(repoRoot, 'native/rust/Cargo.toml'));
  let exe: string | undefined;
  if (opts.host) {
    if (!exists(opts.host)) throw new Error(`Windows host exe not found: ${opts.host}`);
    exe = opts.host;
  } else {
    const staged = checkout
      ? [
          join(repoRoot, 'examples/windows/dist/BakeNative/bakenative-app.exe'),
          join(repoRoot, 'native/rust/target/release/bakenative-app.exe'),
        ]
          .filter((p) => exists(p))
          .sort((a, b) => stat(b).mtimeMs - stat(a).mtimeMs)
      : [];
    const candidates = [...staged, resolvePackaged('bakenative-app')].filter((p): p is string => Boolean(p));
    exe = candidates.find((p) => exists(p));
    if (!exe)
      throw new Error(
        checkout
          ? `no Windows host exe: pass --host <bakenative-app.exe> (or set BAKE_WINDOWS_HOST), or stage one with \`pnpm windows -- --no-run\`. Looked at:\n  ${candidates.join('\n  ')}`
          : 'no Windows host exe: @bake-native/toolchain-win32-x64 (an optional dependency of bake-native) is not installed. Reinstall bake-native with optional dependencies, or pass --host <bakenative-app.exe> (or set BAKE_WINDOWS_HOST).',
      );
  }
  const base = env.BAKE_HERMES_ARTIFACTS ?? join(repoRoot, 'native/hermes/artifacts');
  const artifacts = exists(join(base, 'hermesvm.dll')) ? base : join(base, 'windows/x64');
  const stage = join(opts.root, '.bake/dev-host');
  mkdir(stage, { recursive: true });
  // The VC++ runtime: the toolchain package carries it next to the exe; elsewhere the system's is used.
  for (const dll of ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll']) {
    const from = join(exe, '..', dll);
    if (exists(from)) {
      const dest = join(stage, dll);
      if (shouldCopyStagedFile(stat(from), exists(dest) ? stat(dest) : null)) {
        copyFile(from, dest);
      }
    }
  }
  const st = stat(exe);
  const copy = join(stage, `${basename(exe, '.exe')}-${st.size}-${Math.floor(st.mtimeMs)}.exe`);
  if (!exists(copy)) copyFile(exe, copy);
  // The Hermes DLLs the exe loads: hermesvm.dll, and the JSI bridge when the exe has it as a DLL
  // of its own (a host that links the bridge names only hermesvm.dll).
  const image = readBytes(exe);
  for (const dll of ['bakenative_hermes.dll', 'hermesvm.dll']) {
    const from = [join(exe, '..', dll), join(artifacts, dll)].find((p) => exists(p));
    if (!from) {
      if (!needsHermesBridgeDll(image, dll)) continue;
      throw new Error(`${dll} is not next to ${exe} nor in ${artifacts}: run \`pnpm hermes\` first`);
    }
    const dest = join(stage, dll);
    if (shouldCopyStagedFile(stat(from), exists(dest) ? stat(dest) : null)) {
      copyFile(from, dest);
    }
  }
  // Copy sibling prebuilt desktop plugin/Intl DLLs beside the staged dev exe when present.
  for (const dll of [WINDOWS_DESKTOP_PLUGIN_FILE, WINDOWS_DESKTOP_INTL_FILE]) {
    const from = join(exe, '..', dll);
    if (exists(from)) {
      const dest = join(stage, dll);
      if (shouldCopyStagedFile(stat(from), exists(dest) ? stat(dest) : null, true)) {
        copyFile(from, dest);
      }
    }
  }
  return copy;
}

/** The Mac host binary: --host (a binary or a .app), $BAKE_MAC_HOST, checkout bakenative-app / MacApp, or @bake-native/toolchain-darwin-arm64. */
export function macHost(opts: { host?: string }, deps: DesktopHostDeps = {}): string {
  const env = deps.env ?? process.env;
  const repoRoot = deps.repoRoot ?? repo;
  const resolvePackaged = deps.packagedTool ?? packagedTool;
  const exists = deps.fs?.existsSync ?? existsSync;
  const readUtf8 = deps.fs?.readFileUtf8 ?? ((p: string) => readFileSync(p, 'utf8'));

  const binary = (p: string | undefined): string | undefined => {
    if (!p || !p.endsWith('.app')) return p;
    const plist = join(p, 'Contents/Info.plist');
    const plistXml = exists(plist) ? readUtf8(plist) : null;
    return join(p, 'Contents/MacOS', extractMacAppExecutableName(plistXml, p));
  };
  if (opts.host) {
    const resolved = binary(opts.host);
    if (!resolved || !exists(resolved)) {
      throw new Error(`Mac host executable not found: ${resolved ?? opts.host}`);
    }
    return resolved;
  }
  const checkout = exists(join(repoRoot, 'native/rust/Cargo.toml'));
  const packaged = (() => {
    const bin = resolvePackaged('bakenative-app');
    if (!bin) return undefined;
    return isCheckoutStagingPackagedTool(bin, checkout, repoRoot) ? undefined : bin;
  })();
  const candidates = [
    binary(env.BAKE_MAC_HOST),
    ...(checkout
      ? [
          join(repoRoot, 'native/rust/target/release/bakenative-app'),
          join(repoRoot, 'examples/mac/.build/debug/MacApp'),
        ]
      : []),
    packaged,
  ].filter((p): p is string => Boolean(p));
  const exe = candidates.find((p) => exists(p));
  if (!exe)
    throw new Error(
      checkout
        ? `no Mac host: pass --host <binary or .app> (or set BAKE_MAC_HOST), or build bakenative-app (\`cargo build --release --manifest-path native/rust/Cargo.toml -p bake-host-gpui --bin bakenative-app\`). Looked at:\n  ${candidates.join('\n  ')}`
        : 'no Mac host: @bake-native/toolchain-darwin-arm64 (an optional dependency of bake-native) is not installed. Reinstall bake-native with optional dependencies, or pass --host <binary or .app> (or set BAKE_MAC_HOST).',
    );
  return exe;
}
