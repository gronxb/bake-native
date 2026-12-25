#!/usr/bin/env node
// Builds the parity5 test variants for each target (tests/e2e/.out/parity5/):
//   web   variants/<name>/dist/web            (served to Playwright Chromium)
//   ios   examples/ios-brownfield (Debug) with OctaneBundle/<name>/ for every variant (+ the
//         self-test's mutated variants), installed on E2E_IOS_DEVICE
//   mac   variants/<name>/dist/mac (+ fonts/) and the parity5 macOS host (swift build, Debug)
//   windows  variants/<name>/dist/windows (app.hbc + baked app.baked, + fonts/; not swift-ui) and
//         the parity5 host (bake-host-gpui's bakenative-parity5, release), staged in windows-host/
//         with the Hermes DLLs and the Windows engine's probe (bake-win-probe), which takes its
//         captures (MSVC: cl on PATH or $BAKE_MSVC_ENV, e.g. env.ps1)
//   android  variants/<name>/dist/android (baked, + fonts/; not swift-ui) and the bakenative-demo
//         debug APK with Parity5Activity (libbakenative.so from native/android/bakenative/build-rust.sh
//         when missing: BAKE_HERMES_ARTIFACTS must have android/<abi>); BAKE_ANDROID_ABIS picks the
//         ABIs (arm64-v8a default, arm64-v8a,x86_64 for x86_64 emulators); on Windows the shell
//         steps run in Git for Windows' bash ($BAKE_BASH)
//   node tests/e2e/parity5/build.ts [--targets web,ios,mac] [--variants a,b] [--no-apk] [--error-fixture]
// --no-apk (android): the bundles only, no libbakenative.so or APK; for a runner that drives an
//   emulator on another machine with the demo app already installed (parity5/android.e2e.ts uses it).
// --error-fixture (android): also the red error overlay fixture
//   (native/rust/crates/bake-host-windows/tests/error-fixture/App.tsrx in a copy of examples/app at
//   examples/app/dist/fixtures/errors), bundled into the APK as `errors` (DemoActivity
//   `--es example errors`, error-overlay/android.e2e.ts). The overlay needs a debug-featured core:
//   BAKE_RUST_FEATURES=perf-monitor (rebuild without it before size or perf runs).
// PARITY5_SKIP_BUILD=1 skips it (reuse the built variants and hosts).
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { checkReferenceCoverage } from './coverage.ts';
import { stampFramework, stampInputs } from './inputs.ts';
import { FRAMEWORK_ROOTS, sourceDisk, sourceState } from '../support/source-digest.ts';
import { acquireIosHost } from '../control/ios-host.ts';
import { checkFreeSimulator } from '../agent-device-runner.ts';
import { iosAppPath, iosBuildArguments, iosHooksConfiguration } from '../ios-configuration.ts';
import { IOS_APP_STAMP, checkInstalled, newStamp, writeStamp } from './app-stamp.ts';
import { defaultHermesc } from '../../../packages/cli/dist/internal.js';
import {
  ALL,
  ANDROID_NOT_APPLICABLE,
  MAC_NOT_APPLICABLE,
  MUTATIONS,
  WINDOWS_NOT_APPLICABLE,
  makeVariant,
  onTarget,
  out,
  repo,
} from './variants.ts';

if (process.env.PARITY5_SKIP_BUILD) {
  console.log('parity5 build: skipped (PARITY5_SKIP_BUILD)');
  process.exit(0);
}
const argv = process.argv.slice(2);
const opt = (n, d) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : d;
};
const targets = opt('--targets', 'web,ios,mac').split(',');
const variants = opt('--variants', ALL.join(',')).split(',');
const mutated = Object.keys(MUTATIONS).filter((m) => variants.includes(MUTATIONS[m].base));
// The hermesc `bake build` uses: $BAKE_HERMESC (its variable), $HERMESC (this script's old name, still
// accepted), else bake build's own discovery ($BAKE_HERMES_ARTIFACTS, then native/hermes/artifacts).
const hermesc = process.env.BAKE_HERMESC || process.env.HERMESC || defaultHermesc();
if (!hermesc && targets.some((t) => t !== 'web')) {
  throw new Error('hermesc not found: set BAKE_HERMESC or BAKE_HERMES_ARTIFACTS, or run pnpm hermes');
}
const bake = join(repo, 'packages/cli/dist/bake.js');
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: repo, ...o });
const frameworkNow = () => sourceState(FRAMEWORK_ROOTS, sourceDisk(repo)).digest;
const framework = frameworkNow();
function stampBuild(root, target) {
  if (frameworkNow() !== framework)
    throw new Error('packages, registry or lockfile changed during this build: run it again');
  stampInputs(root, target);
  stampFramework(root, target, framework);
}

const iosForm = targets.includes('ios') ? iosHooksConfiguration() : 'Debug';
if (targets.includes('ios')) process.once('exit', await acquireIosHost());
const roots = Object.fromEntries([...variants, ...mutated].map((v) => [v, makeVariant(v)]));
console.log(`parity5 variants: ${Object.keys(roots).join(', ')}`);

if (targets.includes('web')) {
  const built = [];
  for (const v of variants.filter((x) => onTarget(x, 'web'))) {
    run('node', [bake, 'build', '--root', roots[v], '--target', 'web']);
    stampBuild(roots[v], 'web');
    built.push(v);
  }
  if (!argv.includes('--variants')) checkReferenceCoverage(ALL, built);
}

if (targets.includes('mac')) {
  for (const v of [...variants, ...mutated].filter((x) => !MAC_NOT_APPLICABLE.includes(x) && onTarget(x, 'mac'))) {
    run('node', [bake, 'build', '--root', roots[v], '--target', 'mac', '--hermesc', hermesc]);
    cpSync(join(roots[v], 'fonts'), join(roots[v], 'dist/mac/fonts'), { recursive: true });
    stampBuild(roots[v], 'mac');
  }
  const targetDir = process.env.CARGO_TARGET_DIR
    ? resolve(process.env.CARGO_TARGET_DIR)
    : join(repo, 'native/rust/target');
  run('cargo', [
    'build',
    '--release',
    '--manifest-path',
    join(repo, 'native/rust/Cargo.toml'),
    '--target-dir',
    targetDir,
    '-p',
    'bake-host-gpui',
    '--bin',
    'bakenative-parity5',
    '--features',
    'bake-host-gpui/layout-dump',
  ]);
}

if (targets.includes('ios')) {
  const udid = process.env.E2E_IOS_DEVICE;
  const session = process.env.E2E_IOS_CLOUD_SESSIONS?.trim();
  if (!udid)
    throw new Error('E2E_IOS_DEVICE is required for the ios target (a free booted simulator; nothing here picks one)');
  if (session && (session.includes(',') || udid.includes(','))) throw new Error('parity5 builds for one iOS lease');
  // Another session owning the simulator must not get this app installed under it.
  if (!session) checkFreeSimulator(udid);
  // name|dir|title|subtitle (build-octane.sh's list format)
  const list = [...variants, ...mutated]
    .filter((x) => onTarget(x, 'ios'))
    .map((v) => `${v}|${roots[v]}|parity5 ${v}|test variant`)
    .join('\n');
  // The app's own Swift (EmbeddedDemos.swift) calls the native modules of brownfield-embed
  // (orderScreen): the generated BakeNativeBundleModules registers only what the bundled examples
  // use, so that example is always bundled too (an extra row, as tests/e2e/ios-build.ts adds).
  const embed =
    "brownfield-embed|examples/brownfield-embed|Embedded section|The Octane section inside the app's UIKit and SwiftUI screens";
  run(join(repo, 'examples/ios-brownfield/build-octane.sh'), [], {
    env: { ...process.env, BAKE_EXAMPLES: list, BAKE_EXTRA_EXAMPLES: embed, HERMESC: hermesc },
  });
  for (const v of [...variants, ...mutated]) if (onTarget(v, 'ios')) stampBuild(roots[v], 'ios');
  // This build's stamp, in the app and next to the build: the iOS leg checks the installed app
  // against it before the run and before every cell (app-stamp.ts).
  const stamp = writeStamp(join(repo, 'examples/ios-brownfield/App/OctaneBundle'), IOS_APP_STAMP, newStamp(iosForm));
  const derived = join(out, '../ios-build');
  run('xcodebuild', [
    '-quiet',
    '-project',
    join(repo, 'examples/ios-brownfield/iOSBrownfield.xcodeproj'),
    '-scheme',
    'iOSBrownfield',
    // The hosts' text then says in the layout dump how many lines it drew.
    ...iosBuildArguments(derived, iosForm, ['BAKE_DRAWN_LINES']),
    '-destination',
    session ? 'generic/platform=iOS Simulator' : `platform=iOS Simulator,id=${udid}`,
    'build',
  ]);
  const app = iosAppPath(derived, iosForm);
  if (session) {
    run('agent-device', ['install', 'com.bakenative.examples.brownfield', app, '--session', session]);
  } else {
    // Right before installing: still nobody else's simulator.
    checkFreeSimulator(udid);
    run('xcrun', ['simctl', 'install', udid, app]);
  }
  checkInstalled(udid, 'com.bakenative.examples.brownfield', IOS_APP_STAMP);
  console.log(`✓ ios app installed on ${udid}: ${stamp}`);
}

if (targets.includes('windows')) {
  const env = msvcEnv();
  for (const v of [...variants, ...mutated].filter(
    (x) => !WINDOWS_NOT_APPLICABLE.includes(x) && onTarget(x, 'windows'),
  )) {
    run('node', [bake, 'build', '--root', roots[v], '--target', 'windows', '--hermesc', hermesc], { env });
    cpSync(join(roots[v], 'fonts'), join(roots[v], 'dist/windows/fonts'), { recursive: true });
    stampBuild(roots[v], 'windows');
  }
  const targetDir = process.env.CARGO_TARGET_DIR
    ? resolve(process.env.CARGO_TARGET_DIR)
    : join(repo, 'native/rust/target');
  run(
    'cargo',
    [
      'build',
      '--release',
      '--manifest-path',
      join(repo, 'native/rust/Cargo.toml'),
      '--target-dir',
      targetDir,
      '-p',
      'bake-host-gpui',
      '--bin',
      'bakenative-parity5',
      '--features',
      'bake-host-gpui/layout-dump',
      '-p',
      'bake-win-probe',
      '--bin',
      'bakenative-win-probe',
    ],
    { env },
  );
  const stage = join(out, 'windows-host');
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  for (const exe of ['bakenative-parity5.exe', 'bakenative-win-probe.exe'])
    cpSync(join(targetDir, 'release', exe), join(stage, exe));
  const hermesDir = join(process.env.BAKE_HERMES_ARTIFACTS ?? join(repo, 'native/hermes/artifacts'), 'windows/x64');
  for (const f of ['bakenative_hermes.dll', 'hermesvm.dll']) {
    if (existsSync(join(hermesDir, f))) cpSync(join(hermesDir, f), join(stage, f));
  }
}

if (targets.includes('android')) {
  // bake build bakes with the host Hermes (native/hermes/artifacts); BAKE_HERMES_ARTIFACTS is the
  // Android one (build-rust.sh), so it is not passed to bake build.
  const env = { ...process.env };
  delete env.BAKE_HERMES_ARTIFACTS;
  for (const v of [...variants, ...mutated].filter(
    (x) => !ANDROID_NOT_APPLICABLE.includes(x) && onTarget(x, 'android'),
  )) {
    run('node', [bake, 'build', '--root', roots[v], '--target', 'android', '--hermesc', hermesc], { env });
    cpSync(join(roots[v], 'fonts'), join(roots[v], 'dist/android/fonts'), { recursive: true });
    stampBuild(roots[v], 'android');
  }
}

if (targets.includes('android') && !argv.includes('--no-apk')) {
  const { BAKE_HERMES_ARTIFACTS: androidHermes } = process.env;
  const android = join(repo, 'native/android');
  // Always rebuilt when the Android Hermes is known (a no-op build takes seconds): the JNI
  // signatures the Kotlin side calls are not covered by the schema digest, so a stale
  // libbakenative.so fails at run time.
  // BAKE_ANDROID_ABIS: arm64-v8a (default), arm64-v8a,x86_64 for x86_64 emulators. build-rust.sh
  // and gradlew are POSIX scripts: Git for Windows' bash on Windows.
  const abis = (process.env.BAKE_ANDROID_ABIS || 'arm64-v8a')
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);
  const shell = process.platform === 'win32' ? gitBash() : 'sh';
  if (androidHermes)
    run(shell, [join(android, 'bakenative/build-rust.sh')], {
      env: { ...process.env, BAKE_ANDROID_ABIS: abis.join(',') },
    });
  else {
    const missing = abis.filter(
      (abi) => !existsSync(join(android, 'bakenative/build/rustJniLibs', abi, 'libbakenative.so')),
    );
    if (missing.length)
      throw new Error(
        `libbakenative.so is not built for ${missing.join(', ')}: set BAKE_HERMES_ARTIFACTS (android/<abi>) or run native/android/bakenative/build-rust.sh`,
      );
  }
  const bundles = [];
  if (argv.includes('--error-fixture')) {
    // examples/app's package with the fixture's App.tsrx (as examples/windows/windows.ts --error-fixture).
    const fixture = join(repo, 'examples/app/dist/fixtures/errors');
    rmSync(fixture, { recursive: true, force: true });
    mkdirSync(join(fixture, 'src'), { recursive: true });
    copyFileSync(join(repo, 'examples/app/package.json'), join(fixture, 'package.json'));
    copyFileSync(
      join(repo, 'native/rust/crates/bake-host-windows/tests/error-fixture/App.tsrx'),
      join(fixture, 'src/App.tsrx'),
    );
    const env = { ...process.env };
    delete env.BAKE_HERMES_ARTIFACTS;
    run('node', [bake, 'build', '--root', fixture, '--target', 'android', '--hermesc', hermesc], { env });
    bundles.push(`errors=${join(fixture, 'dist/android')}`);
  }
  // Assemble only (never install* / connected*: the runner installs on the serial it was given).
  run(
    shell,
    [
      join(android, 'gradlew'),
      '--no-watch-fs',
      '-q',
      `-Pbakenative.abis=${abis.join(',')}`,
      ...(bundles.length ? [`-PbakeNativeBundles=${bundles.join(',')}`] : []),
      ':bakenative-demo:assembleDebug',
    ],
    { cwd: android },
  );
}

/** Git for Windows' bash: $BAKE_BASH, else beside the git on PATH (<Git>\cmd\git.exe ->
 *  <Git>\bin\bash.exe), never WSL's System32\bash.exe (as examples/android/android.ts). */
function gitBash() {
  if (process.env.BAKE_BASH) return process.env.BAKE_BASH;
  const candidates = [];
  const gitExe = spawnSync('where.exe', ['git'], { encoding: 'utf8' }).stdout?.split(/\r?\n/).find(Boolean);
  if (gitExe)
    candidates.push(resolve(dirname(gitExe), '../bin/bash.exe'), resolve(dirname(gitExe), '../../bin/bash.exe'));
  candidates.push(join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/bin/bash.exe'));
  const found = candidates.find((c) => existsSync(c));
  if (!found)
    throw new Error("Git for Windows' bash not found: install Git for Windows or set BAKE_BASH to its bin\\bash.exe");
  return found;
}

/** process.env, plus the MSVC environment when cl is not on PATH ($BAKE_MSVC_ENV: a .ps1 or .bat,
 *  as in examples/windows/windows.ts). */
function msvcEnv() {
  if (spawnSync('where.exe', ['cl.exe'], { stdio: 'ignore' }).status === 0) return process.env;
  const script = process.env.BAKE_MSVC_ENV;
  if (!script || !existsSync(script))
    throw new Error(
      'cl.exe is not on PATH: run from an MSVC developer shell, or set BAKE_MSVC_ENV to your toolchain environment script (.ps1 or .bat)',
    );
  const text = script.toLowerCase().endsWith('.ps1')
    ? execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          `. '${script.replaceAll("'", "''")}' | Out-Null; Get-ChildItem env: | ForEach-Object { $_.Name + '=' + $_.Value }`,
        ],
        { encoding: 'utf8', maxBuffer: 16 << 20 },
      )
    : // Verbatim: Node would escape the quotes around the path as \" for the C runtime, which cmd does not read.
      // Node reads this option here too, but its types name it only for the asynchronous call.
      execFileSync('cmd.exe', ['/d', '/s', '/c', `""${script}" >nul && set"`], {
        encoding: 'utf8',
        maxBuffer: 16 << 20,
        ...{ windowsVerbatimArguments: true },
      });
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) env[line.slice(0, i)] = line.slice(i + 1);
  }
  return env;
}
