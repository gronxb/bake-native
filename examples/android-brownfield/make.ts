#!/usr/bin/env node
// examples/android-brownfield: build the 53-app dual-tab Brownfield Signal Engine app
// (com.bakenative.examples.brownfield, React + Octane tabs), install on device, and verify launch.
//
//   node examples/android-brownfield/make.ts                 release APK, install, launch
//   node examples/android-brownfield/make.ts --no-run        build APK only
//   node examples/android-brownfield/make.ts --bundles-only  build React + Octane bundles only
//   node examples/android-brownfield/make.ts --skip-bundles  reuse build/react and build/octane
//   node examples/android-brownfield/make.ts --skip-rust     reuse native/android/bakenative/build/rustJniLibs
//   node examples/android-brownfield/make.ts --debug         debug APK
//   node examples/android-brownfield/make.ts --only a,b      rebuild only named bundles
//   node examples/android-brownfield/make.ts --e2e           include e2e catalog rows
//   node examples/android-brownfield/make.ts --abis a,b      arm64-v8a (default), armeabi-v7a, x86_64
//   node examples/android-brownfield/make.ts --serial <id>   target adb device serial
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP,
  RENDERER,
  RENDERERS,
  bundles as catalogBundles,
  examplesJson,
  exceptions,
  rows as catalogRows,
} from '../brownfield-catalog.ts';
import { paddedApp } from '../../tools/perf/hbc-pad.ts';
import { parseAndroidAbis } from '../../packages/codegen/src/link/android-abis.ts';
import { extraValues, parseExtras, withExtraRows } from './extra-rows.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const argv = process.argv.slice(2).filter((a) => a !== '--');
const flag = (n) => argv.includes(n);
const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const release = !flag('--debug');
const variant = release ? 'Release' : 'Debug';
const CATALOG_ACTIVITY = 'com.bakenative.examples.brownfield.CatalogActivity';
const SKIP = exceptions().filter((e) => e.missing === 'android');

const windows = process.platform === 'win32';
const abis = parseAndroidAbis(opt('--abis') ?? 'arm64-v8a').map(({ abi }) => abi);
const defaultSdk = windows
  ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), 'Android/Sdk')
  : process.platform === 'darwin'
    ? join(homedir(), 'Library/Android/sdk')
    : join(homedir(), 'Android/Sdk');
const sdk = process.env.ANDROID_SDK_ROOT ?? process.env.ANDROID_HOME ?? defaultSdk;
const ndk = process.env.ANDROID_NDK_ROOT ?? process.env.ANDROID_NDK_HOME ?? join(sdk, 'ndk/28.2.13676358');
const artifacts = process.env.BAKE_HERMES_ARTIFACTS ?? join(root, 'native/hermes/artifacts');
const env = {
  ...process.env,
  ANDROID_HOME: sdk,
  ANDROID_SDK_ROOT: sdk,
  ANDROID_NDK_ROOT: ndk,
  ANDROID_NDK_HOME: ndk,
  BAKE_HERMES_ARTIFACTS: artifacts,
  BAKE_ANDROID_ABIS: abis.join(','),
};
const adbExe = join(sdk, windows ? 'platform-tools/adb.exe' : 'platform-tools/adb');
const adbPath = existsSync(adbExe) ? adbExe : 'adb';
const shell = windows ? gitBash() : 'sh';
const bake = join(root, 'packages/cli/dist/bake.js');
const outOf = (renderer) => join(here, 'build', RENDERER[renderer].android);

const t0 = performance.now();
const step = (name) => {
  const s = performance.now();
  console.log(`==> ${name}`);
  return () => console.log(`    ${((performance.now() - s) / 1000).toFixed(1)} s`);
};

// 1. Build React + Octane Signal Engine bundles from examples/brownfield-catalog.ts.
const e2e = flag('--e2e');
const catalogRowsOf = (renderer) =>
  catalogBundles('android', undefined, { renderer, e2e }).map((b) => ({
    name: b.bundle,
    dir: b.example,
    fonts: b.fonts,
    project: b.pad ? join(here, 'build/e2e-src', b.bundle) : resolve(root, b.example),
    pad: b.pad,
  }));
const extra = parseExtras(extraValues(argv), { root, taken: RENDERERS.flatMap(catalogRowsOf).map((r) => r.name) });
if (extra.problems) fail(extra.problems.join('\n'));
const rowsOf = (renderer) => [...catalogRowsOf(renderer), ...(renderer === 'octane' ? extra.rows : [])];

if (!flag('--skip-bundles')) {
  const only = opt('--only')
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const app of RENDERERS) {
    const out = outOf(app);
    if (!only) rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    for (const r of rowsOf(app)) {
      if (only && !only.includes(r.name)) continue;
      buildBundle(app, r, out);
    }
    const generated = examplesJson('android', undefined, { renderer: app, e2e });
    writeFileSync(join(out, 'examples.json'), app === 'octane' ? withExtraRows(generated, extra.rows) : generated);
    writeFileSync(join(out, 'build.json'), JSON.stringify({ commit: commit() }) + '\n');
  }
}

function buildBundle(app, r, out) {
  const done = step(`bake build --target android --bake ${r.dir} (${app}: ${r.name})`);
  const project = r.project;
  // The row's example copied with app.hbc padded by code that never runs (tools/perf/hbc-pad.ts).
  if (r.pad) paddedApp({ from: resolve(root, r.dir), to: project, statements: r.pad });
  const style = [];
  if (r.fonts.geist) {
    const geistCss = join(root, 'packages/core/fonts/geist.css');
    const geistMonoCss = join(root, 'packages/core/fonts/geist-mono.css');
    const catalogGeist = join(root, 'examples/ios-brownfield/geist.css');
    if (existsSync(geistCss)) style.push('--style', geistCss);
    if (r.fonts.mono && existsSync(geistMonoCss)) style.push('--style', geistMonoCss);
    if (existsSync(catalogGeist)) style.push('--style', catalogGeist);
  }
  rmSync(join(project, 'dist/android'), { recursive: true, force: true });
  const b = spawnSync(process.execPath, [bake, 'build', '--root', project, '--target', 'android', ...style], {
    env,
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  });
  if (b.status !== 0) {
    fail(`bake build ${r.dir} failed:\n${((b.stdout ?? '') + (b.stderr ?? '')).slice(-6000)}`);
  }
  const dist = join(project, 'dist/android');
  if (!existsSync(join(dist, 'app.hbc'))) fail(`${dist}/app.hbc was not produced`);
  const dest = join(out, r.name);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const localizedFrames = readdirSync(dist).filter((name) => /^(app|frame)\.[A-Za-z0-9-]+\.baked$/.test(name));
  for (const f of [
    'app.hbc',
    'frame.baked',
    'app.baked',
    'app.css',
    'manifest.json',
    'frames',
    'assets',
    'fonts',
    ...localizedFrames,
  ]) {
    if (existsSync(join(dist, f))) cpSync(join(dist, f), join(dest, f), { recursive: true });
  }
  const chunks = join(dist, 'chunks');
  if (existsSync(chunks)) {
    cpSync(chunks, join(dest, 'chunks'), {
      recursive: true,
      filter: (path) => path === chunks || path.endsWith('.hbc'),
    });
  }
  if (existsSync(join(project, 'fonts'))) cpSync(join(project, 'fonts'), join(dest, 'fonts'), { recursive: true });
  done();
}

run(process.execPath, [join(root, 'examples/brownfield-modules.ts'), 'android']);

if (flag('--bundles-only')) process.exit(0);

// 2. Rust JNI library (`libbakenative.so`) + Hermes.
if (!flag('--skip-rust')) {
  for (const abi of abis) {
    for (const f of ['libhermesvm.so', 'libbakehermes.so', 'libc++_shared.so']) {
      if (!existsSync(join(artifacts, 'android', abi, f))) {
        fail(`${join(artifacts, 'android', abi, f)} is missing: run \`pnpm hermes -- --android\``);
      }
    }
  }
  const done = step(`build-rust.sh (${abis.join(', ')})`);
  run(shell, [join(root, 'native/android/bakenative/build-rust.sh')]);
  done();
}

// 3. Gradle APK build.
let done = step(`gradlew :app:assemble${variant}`);
run(
  shell,
  [
    join(here, 'gradlew'),
    '--no-watch-fs',
    '-q',
    ...RENDERERS.map((r) => `-Pbrownfield.${RENDERER[r].android}.assets=${outOf(r)}`),
    `-Pbakenative.abis=${abis.join(',')}`,
    `:app:assemble${variant}`,
  ],
  { cwd: here },
);
done();
const apkDir = join(here, 'app/build/outputs/apk', variant.toLowerCase());
const apk = join(
  apkDir,
  readdirSync(apkDir).find((f) => f.endsWith('.apk')),
);
console.log(`==> ${relative(root, apk)}`);
for (const { id, renderer, why } of SKIP) console.log(`    not in the ${renderer} tab: ${id} (${why})`);
if (flag('--no-run')) process.exit(0);

// 4. Install and launch on device.
const serial = pickDevice();
const lock = opt('--lock') ?? process.env.BAKE_DEVICE_LOCK;
const adb = (...a) => capture(adbPath, ['-s', serial, ...a]);
withLock(lock, () => {
  const pkg = APP.id;
  done = step(`install ${pkg} on ${serial}`);
  run(adbPath, ['-s', serial, 'install', '-r', apk]);
  done();
  adb('logcat', '-c');
  adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP');
  const started = adb('shell', 'am', 'start', '-W', '-S', '-n', `${pkg}/${CATALOG_ACTIVITY}`);
  console.log(
    `==> ${pkg} started${started.match(/TotalTime: (\d+)/) ? ` (${started.match(/TotalTime: (\d+)/)[1]} ms)` : ''}`,
  );
  const firstTitle = catalogRows('android', undefined, { renderer: 'octane' }).find(
    (r) => r.section === 'screen',
  )?.title;
  console.log(
    `==> launched dual-tab catalog (Octane first screen: ${firstTitle ?? 'none'}) in ${((performance.now() - t0) / 1000).toFixed(0)} s`,
  );
});

function commit() {
  const r = spawnSync('git', ['-C', root, 'rev-parse', '--short=8', 'HEAD'], { encoding: 'utf8' });
  const dirty = spawnSync('git', ['-C', root, 'diff', '--quiet', 'HEAD']).status !== 0;
  return (r.stdout?.trim() || 'unknown') + (dirty ? '+dirty' : '');
}

function withLock(file, fn) {
  if (!file) return fn();
  while (existsSync(file)) {
    console.log(`    waiting for ${file}: ${readFileSync(file, 'utf8').split('\n')[0]}`);
    sleep(15000);
  }
  writeFileSync(
    file,
    `${process.env.BAKE_LANE ?? 'make.ts'}, PID ${process.pid}, ${new Date().toISOString()}, 10 min (android-brownfield make.ts)\n`,
  );
  const release = () => {
    try {
      spawnSync(adbPath, ['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_HOME']);
    } catch {}
    rmSync(file, { force: true });
  };
  process.on('exit', release);
  fn();
  release();
  process.off('exit', release);
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function pickDevice() {
  const wanted = opt('--serial') ?? process.env.ANDROID_SERIAL;
  const listed = capture(adbPath, ['devices'])
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((p) => p[1] === 'device')
    .map((p) => p[0]);
  if (wanted) {
    if (!listed.includes(wanted)) fail(`${wanted} is not connected (adb devices: ${listed.join(', ') || 'none'})`);
    return wanted;
  }
  if (listed.length === 1) return listed[0];
  fail(
    listed.length
      ? `several devices (${listed.join(', ')}): pass --serial <serial> or set ANDROID_SERIAL`
      : 'no device (or pass --no-run)',
  );
}

function run(cmd, args, o = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', env, cwd: root, ...o });
  if (r.status !== 0) fail(`${cmd} ${args.join(' ')} failed (${r.error?.message ?? `exit ${r.status}`})`);
}

function capture(cmd, args) {
  try {
    return execFileSync(cmd, args, {
      encoding: 'utf8',
      env,
      cwd: root,
      maxBuffer: 64 << 20,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    fail(`${cmd} ${args.join(' ')} failed${e.stdout ? `:\n${String(e.stdout).slice(0, 4000)}` : ''}`);
  }
}

function gitBash() {
  if (process.env.BAKE_BASH) return process.env.BAKE_BASH;
  const candidates = [];
  const gitExe = spawnSync('where', ['git'], { encoding: 'utf8' }).stdout?.split(/\r?\n/).find(Boolean);
  if (gitExe)
    candidates.push(resolve(dirname(gitExe), '../bin/bash.exe'), resolve(dirname(gitExe), '../../bin/bash.exe'));
  candidates.push(join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/bin/bash.exe'));
  const found = candidates.find((c) => existsSync(c));
  if (!found) fail("Git for Windows' bash not found: set BAKE_BASH to its bin\\bash.exe");
  return found;
}

function fail(msg) {
  console.error(`android-brownfield: ${msg}`);
  process.exit(1);
}
