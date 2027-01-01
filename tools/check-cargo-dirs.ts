import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const NON_APPLE_RUST_CRATES = new Set([
  'bake-host-android',
  'bake-host-windows',
  'bake-text-windows',
  'bake-text-android',
  'bake-win-probe',
  'bake-host-gpui',
  'bake-wasm',
  'bake-css-lint',
]);

/**
 * Single-source-of-truth SHA-256 digest for `native/rust/artifacts/BakeNativeRust.xcframework`.
 * Covers every Rust/JSI/Apple-header source file, Cargo config, build script, toolchain (`rustc`, `xcodebuild`),
 * slice/profile/feature flags, and Hermes headers so both CI caches and `.bake-check/bake-rust-apple.stamp`
 * fail closed on any input change while ignoring non-Apple crates and tests.
 */
export function rustAppleDigest(repo: string, env: NodeJS.ProcessEnv = process.env): string {
  const hash = createHash('sha256');
  const walkRust = (rel: string) => {
    for (const entry of readdirSync(join(repo, rel), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const sub = join(rel, entry.name);
      if (entry.isDirectory()) {
        if (['target', 'artifacts', 'tests', 'benches'].includes(entry.name)) continue;
        if (rel === join('native', 'rust', 'crates') && NON_APPLE_RUST_CRATES.has(entry.name)) continue;
        walkRust(sub);
      } else if (/\.(rs|toml|oschema|h)$/.test(entry.name) || entry.name === 'Cargo.lock') {
        hash.update(sub).update('\0').update(readFileSync(join(repo, sub)));
      }
    }
  };
  walkRust('native/rust');
  const walkAll = (rel: string) => {
    if (!existsSync(join(repo, rel))) return;
    for (const entry of readdirSync(join(repo, rel), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const sub = join(rel, entry.name);
      if (entry.isDirectory()) walkAll(sub);
      else hash.update(sub).update('\0').update(readFileSync(join(repo, sub)));
    }
  };
  walkAll('native/jsi');
  for (const file of ['.cargo/config.toml', 'tools/build-rust-apple.sh']) {
    if (existsSync(join(repo, file))) hash.update(file).update('\0').update(readFileSync(join(repo, file)));
  }
  hash
    .update(spawnSync('rustc', ['-vV'], { encoding: 'utf8', env }).stdout ?? '')
    .update(spawnSync('xcodebuild', ['-version'], { encoding: 'utf8', env }).stdout ?? '')
    .update(
      `${env.BAKE_RUST_SLICES ?? 'ios ios-sim macos'}|${env.BAKE_RUST_PROFILE ?? 'release'}|${env.BAKE_RUST_FEATURES ?? ''}`,
    );
  for (const k of [
    'RUSTFLAGS',
    'CARGO_ENCODED_RUSTFLAGS',
    'IPHONEOS_DEPLOYMENT_TARGET',
    'MACOSX_DEPLOYMENT_TARGET',
    'SDKROOT',
    'DEVELOPER_DIR',
  ]) {
    hash.update(`|${k}=${env[k] ?? ''}`);
  }
  const slices = (env.BAKE_RUST_SLICES || 'ios ios-sim macos').trim().split(/\s+/).filter(Boolean);
  const hermes = env.BAKE_HERMES_ARTIFACTS ?? join(repo, 'native/hermes/artifacts');
  const walkHermes = (dir: string, prefix = '') => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walkHermes(full, rel);
      else if (entry.name.endsWith('.h')) hash.update(rel).update('\0').update(readFileSync(full));
    }
  };
  walkHermes(join(hermes, 'include'));
  const sliceSdk: Record<string, string> = { ios: 'iphoneos', 'ios-sim': 'iphonesimulator', macos: 'macosx' };
  for (const slice of slices) {
    const sdk = sliceSdk[slice];
    if (!sdk) continue;
    const lib = join(hermes, 'static', sdk, 'libhermes.a');
    if (existsSync(lib)) hash.update(`static/${sdk}/libhermes.a\0`).update(readFileSync(lib));
    else hash.update(`dynamic/${sdk}\0`);
  }
  return hash.digest('hex');
}

export type CargoDirs = {
  /** A program the workspace build of the Rust tests makes. */
  debugBinary: (name: string) => string;
  /** A program built under a specific Cargo profile (defaults to `debug`). */
  profileBinary: (name: string, profile?: string) => string;
  /** Cargo profile args and binary lookup for `signal-engine` (reuses `unit-perf` in CI). */
  signalCargo: { profileArgs: string[]; skipRustUnit: boolean; binary: (name: string) => string };
  /** Env for the short release builds (the CSS linter, the Studio WASM, the docs' demo builds), and
   *  for every step that runs `bake`: its build of the linter finds the one of native-tools here and
   *  waits for no lock another stage holds. */
  toolsCargo: { CARGO_TARGET_DIR: string; CARGO_BUILD_BUILD_DIR: string };
  /** Env for all steps of a stage. */
  stageEnv: Record<string, Record<string, string>>;
};

/** Which cargo folder each part of the check builds in, below `target`. */
export function cargoDirs(
  target: string,
  platform: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): CargoDirs {
  // .cargo/config.toml keeps build files in {workspace-root}/target whatever CARGO_TARGET_DIR says, and
  // cargo locks that directory: the tools get a build directory of their own as well.
  const tools = join(target, 'tools');
  const toolsCargo = { CARGO_TARGET_DIR: tools, CARGO_BUILD_BUILD_DIR: join(tools, 'build') };
  const profileBinary = (name: string, profile = 'debug') =>
    resolve(target, profile, platform === 'win32' ? name + '.exe' : name);
  const signalProfile = env.BAKE_SIGNAL_RUST_PROFILE === 'unit-perf' ? 'unit-perf' : 'debug';
  return {
    debugBinary: (name) => profileBinary(name, 'debug'),
    profileBinary,
    signalCargo: {
      profileArgs: signalProfile === 'debug' ? [] : ['--profile', signalProfile],
      skipRustUnit: env.BAKE_SIGNAL_SKIP_RUST_UNIT === '1',
      binary: (name) => profileBinary(name, signalProfile),
    },
    toolsCargo,
    // The Apple slices share no artifacts with the workspace build of the Rust tests.
    stageEnv: {
      'rust-apple': { CARGO_TARGET_DIR: join(target, 'apple-xcframework') },
      'native-tools': toolsCargo,
    },
  };
}
