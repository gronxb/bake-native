#!/usr/bin/env node
// Builds the app package AARs of tests/package-third-party with the Android SDK, NDK and Gradle
// (no emulator, no device): the .so files with the NDK's clang, the AARs with AGP. The test
// (package-third-party.test.ts) then runs `bake package check` / `host-check` on them.
//
//   node tests/package-third-party/run.ts [--out DIR]
//
//   ANDROID_HOME / ANDROID_SDK_ROOT   the SDK (default: the platform's Android Studio location)
//   ANDROID_NDK_ROOT                  the NDK (default: the newest under <sdk>/ndk)
//   BAKE_GRADLE                        a gradle executable (default: native/android/gradlew)
import { execFileSync, execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../..');
const win = process.platform === 'win32';
export const MODULES = ['alpha', 'beta', 'delta', 'sneaky'];

export function androidSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    win ? join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk') : null,
    process.platform === 'darwin' ? join(homedir(), 'Library/Android/sdk') : join(homedir(), 'Android/Sdk'),
  ];
  return candidates.find((c) => c && existsSync(join(c, 'platforms'))) ?? null;
}

export function androidNdk(sdk) {
  if (process.env.ANDROID_NDK_ROOT && existsSync(process.env.ANDROID_NDK_ROOT)) return process.env.ANDROID_NDK_ROOT;
  const dir = sdk && join(sdk, 'ndk');
  if (!dir || !existsSync(dir)) return null;
  const versions = readdirSync(dir).filter((v) => /^\d+\./.test(v));
  versions.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return versions.length ? join(dir, versions.at(-1)) : null;
}

function prebuilt(ndk) {
  const base = join(ndk, 'toolchains/llvm/prebuilt');
  return join(base, readdirSync(base)[0]);
}

/** Runs a tool; .cmd / .bat launchers on Windows go through the shell, quoted. */
function exec(bin, args) {
  if (!win) return execFileSync(bin, args, { stdio: 'inherit' });
  execSync([bin, ...args].map((a) => `"${a}"`).join(' '), { stdio: 'inherit' });
}

function clang(ndk, out, sources, flags) {
  const bin = join(prebuilt(ndk), 'bin', `aarch64-linux-android28-clang${win ? '.cmd' : ''}`);
  const args = [
    '-shared',
    '-fPIC',
    '-O2',
    '-fvisibility=hidden',
    `-Wl,-soname,${basename(out)}`,
    '-o',
    out,
    ...sources,
    ...flags,
  ];
  exec(bin, args);
}

/** Builds every fixture AAR into `out` and returns their paths ({ alpha: …/alpha.aar, … }). */
export function buildFixtures(out = join(here, 'build/aars')) {
  const sdk = androidSdk();
  const ndk = androidNdk(sdk);
  if (!sdk || !ndk) throw new Error('no Android SDK / NDK (set ANDROID_HOME and ANDROID_NDK_ROOT)');
  const packages = JSON.parse(readFileSync(join(here, 'packages.json'), 'utf8'));
  const gen = join(here, 'build/gen');
  rmSync(gen, { recursive: true, force: true });
  const so = join(gen, 'so');
  mkdirSync(so, { recursive: true });
  const native = join(here, 'android/native');

  for (const m of MODULES) {
    const p = packages[m];
    const assets = join(gen, m, 'assets/bakenative', p.id);
    mkdirSync(assets, { recursive: true });
    writeFileSync(join(assets, 'BakeNativePackage.json'), JSON.stringify({ format: 1, ...p }, null, 2) + '\n');
    mkdirSync(join(gen, m, 'jniLibs/arm64-v8a'), { recursive: true });
    mkdirSync(join(gen, m, 'java'), { recursive: true });
  }
  const jni = (m, file) => join(gen, m, 'jniLibs/arm64-v8a', file);

  // vendorc under its original name (sneaky: undeclared; delta: declared isolated, not renamed).
  clang(ndk, join(so, 'libvendorc.so'), [join(native, 'vendorc.c')], []);
  clang(ndk, join(so, 'libsneaky.so'), [join(native, 'app.c')], [`-L${so}`, '-lvendorc']);
  for (const m of ['sneaky', 'delta']) copyFileSync(join(so, 'libvendorc.so'), jni(m, 'libvendorc.so'));
  copyFileSync(join(so, 'libsneaky.so'), jni('sneaky', 'libsneaky.so'));
  // An NDK libc++_shared.so: this SDK's NDK, outside the runtime's NDK series unless it is r28.
  copyFileSync(
    join(prebuilt(ndk), 'sysroot/usr/lib/aarch64-linux-android/libc++_shared.so'),
    jni('sneaky', 'libc++_shared.so'),
  );
  // beta: vendorc renamed into its namespace (file name and SONAME); libbeta.so links the renamed one.
  clang(ndk, jni('beta', 'libbeta_vendorc.so'), [join(native, 'vendorc.c')], []);
  clang(
    ndk,
    jni('beta', 'libbeta.so'),
    [join(native, 'app.c')],
    [`-L${join(gen, 'beta/jniLibs/arm64-v8a')}`, '-lbeta_vendorc'],
  );
  // beta: vendor's Java sources relocated under com.bakenative.example.beta.isolated (what Shadow's
  // relocate does to bytecode).
  const vendorSrc = readFileSync(join(here, 'android/acme/src/main/java/com/acme/vendor/Vendor.java'), 'utf8');
  const relocated = join(gen, 'beta/java/com/bakenative/example/beta/isolated/com/acme/vendor');
  mkdirSync(relocated, { recursive: true });
  writeFileSync(
    join(relocated, 'Vendor.java'),
    vendorSrc.replace('package com.acme.vendor;', 'package com.bakenative.example.beta.isolated.com.acme.vendor;'),
  );

  const android = join(here, 'android');
  writeFileSync(join(android, 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '/')}\n`);
  const gradle = process.env.BAKE_GRADLE ?? join(repo, 'native/android', win ? 'gradlew.bat' : 'gradlew');
  const args = [
    '-p',
    android,
    '--offline',
    '--console=plain',
    '-q',
    `-PfixtureGen=${gen.replace(/\\/g, '/')}`,
    ...MODULES.map((m) => `:${m}:assembleRelease`),
  ];
  exec(gradle, args);
  mkdirSync(out, { recursive: true });
  const aars: Record<string, string> = {};
  for (const m of MODULES) {
    aars[m] = join(out, `${m}.aar`);
    copyFileSync(join(android, m, 'build/outputs/aar', `${m}-release.aar`), aars[m]);
  }
  // gamma: a package known by its BakeNativePackage.json only (the host check reads it like an AAR's).
  mkdirSync(join(out, 'gamma'), { recursive: true });
  writeFileSync(
    join(out, 'gamma/BakeNativePackage.json'),
    JSON.stringify({ format: 1, ...packages.gamma }, null, 2) + '\n',
  );
  aars.gamma = join(out, 'gamma');
  return aars;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf('--out');
  const aars = buildFixtures(i > 0 ? process.argv[i + 1] : undefined);
  for (const [m, path] of Object.entries(aars)) console.log(`${m.padEnd(7)} ${path}`);
}
