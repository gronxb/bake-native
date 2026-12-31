#!/usr/bin/env node
// `pnpm hermes`: builds Hermes + BakeNative's bridge for the platforms this machine can build.
//   macOS    the SwiftPM plugin (tools/build-hermes): hermesvm.xcframework + static libs for
//            macosx, iphoneos, iphonesimulator; then Android (tools/build-hermes/android.sh:
//            android/{arm64-v8a,armeabi-v7a,x86_64}/{libhermesvm,libbakehermes}.so) when the Android NDK
//            28.2 is installed. The Apple step replaces native/hermes/artifacts, so Android runs
//            after it.
//              --android      Android only (needs native/hermes/artifacts/bin/hermesc already)
//              --no-android   Apple only
//   Windows  tools/build-hermes/windows.ps1 (MSVC): native/hermes/artifacts/windows/x64 with
//            hermesvm.dll, hermesc.exe, bakenative_hermes.dll (built from native/hermes at HEAD).
//              --android      Android only: android.sh in Git for Windows' bash, with the
//                             windows/x64/hermesc.exe above (or BAKE_HERMESC) as host compiler
//              --android --static  the static archives for the runtime AAR (android.sh --static)
// Extra arguments go to the platform script (e.g. `pnpm hermes -- -BuildRoot D:\build`).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
let args = process.argv.slice(2).filter((a) => a !== '--');
const androidOnly = args.includes('--android');
const noAndroid = args.includes('--no-android');
args = args.filter((a) => a !== '--android' && a !== '--no-android');

let cmd, argv;
if (process.platform === 'win32' && androidOnly) {
  // Android on a Windows host: android.sh in Git for Windows' bash (not WSL's System32\bash.exe),
  // with the MSVC build's hermesc.exe (windows.ps1) as the host compiler.
  const sdk =
    process.env.ANDROID_SDK_ROOT ??
    process.env.ANDROID_HOME ??
    join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), 'Android/Sdk');
  const ndk = process.env.ANDROID_NDK_ROOT ?? process.env.ANDROID_NDK_HOME ?? join(sdk, 'ndk/28.2.13676358');
  if (
    !existsSync(join(ndk, 'build/cmake/android.toolchain.cmake')) ||
    !existsSync(join(sdk, 'cmake/3.22.1/bin/cmake.exe'))
  ) {
    console.error(
      `Android Hermes not built: needs the NDK 28.2.13676358 (${ndk}) and SDK CMake 3.22.1 ` +
        '(sdkmanager "ndk;28.2.13676358" "cmake;3.22.1")',
    );
    process.exit(1);
  }
  const bash = process.env.BAKE_BASH ?? join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/bin/bash.exe');
  if (!existsSync(bash)) {
    console.error(`pnpm hermes -- --android: Git for Windows' bash not found at ${bash} (set BAKE_BASH)`);
    process.exit(1);
  }
  cmd = bash;
  argv = [resolve(here, 'android.sh'), ...args];
} else if (process.platform === 'win32') {
  cmd = 'powershell.exe';
  argv = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve(here, 'windows.ps1'), ...args];
} else if (process.platform === 'darwin') {
  if (!androidOnly) {
    const apple = spawnSync(
      'swift',
      [
        'package',
        '--package-path',
        'tools/build-hermes',
        '--allow-writing-to-package-directory',
        '--allow-writing-to-directory',
        root,
        '--allow-network-connections',
        'all',
        'build-hermes',
        ...(args.length ? args : ['--platforms', 'macosx,iphoneos,iphonesimulator', '--static']),
      ],
      { cwd: root, stdio: 'inherit' },
    );
    if (apple.status !== 0) process.exit(apple.status ?? 1);
  }
  if (noAndroid) process.exit(0);
  const sdk = process.env.ANDROID_SDK_ROOT ?? process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk');
  const ndk = process.env.ANDROID_NDK_ROOT ?? process.env.ANDROID_NDK_HOME ?? join(sdk, 'ndk/28.2.13676358');
  if (
    !existsSync(join(ndk, 'build/cmake/android.toolchain.cmake')) ||
    !existsSync(join(sdk, 'cmake/3.22.1/bin/cmake'))
  ) {
    const msg =
      `Android Hermes not built: needs the NDK 28.2.13676358 (${ndk}) and SDK CMake 3.22.1 ` +
      '(sdkmanager "ndk;28.2.13676358" "cmake;3.22.1"), then `pnpm hermes -- --android`';
    if (androidOnly) {
      console.error(msg);
      process.exit(1);
    }
    console.log(`==> ${msg}`);
    process.exit(0);
  }
  cmd = 'bash';
  argv = [resolve(here, 'android.sh'), ...(androidOnly ? args : [])];
} else {
  console.error('pnpm hermes: Linux builds Hermes for Android only (tools/build-hermes/android.sh)');
  process.exit(2);
}
const r = spawnSync(cmd, argv, { cwd: root, stdio: 'inherit' });
process.exit(r.status ?? 1);
