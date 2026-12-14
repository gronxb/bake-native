// First-party module registration (src/native-link.ts, `bake native link`): the generated files
// per host family, their determinism, and the modules `bake build` records in manifest.json
// `requires.modules` for the fixture apps in tests/native-modules/apps (`// modules:` header).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, onTestFinished } from 'vitest';
import { fileURLToPath } from 'node:url';
import { FIRST_PARTY_MODULES } from '@bake-native/compiler';
import {
  bundleAppModules,
  bundleModules,
  FIRST_PARTY,
  moduleUnits,
  registrationFiles,
  writeRegistration,
} from '../src/native-link.ts';
import { parseModuleSpec } from '../src/native-specs.ts';
import { readViewSpec } from '../src/native-views.ts';
// The app modules' and views' native dependencies (<Name>.native.json) and their wiring.
import './native-deps.test.ts';

const bake = fileURLToPath(new URL('../dist/bake.js', import.meta.url));
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const apps = join(repo, 'tests/native-modules/apps');

function tmp(t, name = 'bake-native-link-') {
  const dir = mkdtempSync(join(tmpdir(), name));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const byPath = (files) => Object.fromEntries(files.map((f) => [f.path, f.text]));

test('the catalog is the first-party module list of compat.ts', () => {
  assert.deepEqual(Object.keys(FIRST_PARTY).sort(), [...FIRST_PARTY_MODULES].sort());
  for (const m of Object.values(FIRST_PARTY)) {
    for (const t of m.targets) assert.ok(moduleUnits(t, [m.name]).length === 1, `${m.name} on ${t} has a build unit`);
  }
});

test('apple: a SwiftPM package that depends on exactly the used module products', () => {
  const files = byPath(registrationFiles('ios', ['Share'], { bakenative: '../..' }));
  assert.deepEqual(Object.keys(files), [
    'Package.swift',
    'Sources/BakeNativeAppModules/BakeNativeAppModules.swift',
    'BakeNativeBundleModules.swift',
  ]);
  const pkg = files['Package.swift'];
  assert.match(pkg, /\.package\(name: "BakeNative", path: "\.\.\/\.\."\)/);
  assert.match(pkg, /\.product\(name: "BakeNativeKit", package: "BakeNative"\)/);
  assert.match(pkg, /\.product\(name: "BakeNativeModuleShare", package: "BakeNative"\)/);
  assert.doesNotMatch(pkg, /BakeNativeModuleClipboard|BakeNativeModuleLinking/);
  const swift = files['Sources/BakeNativeAppModules/BakeNativeAppModules.swift'];
  assert.match(swift, /^import BakeNativeModuleShare$/m);
  // A plain enum the app passes to the host view: no Objective-C, no lookup by name.
  assert.match(swift, /^public enum BakeNativeAppModules: BakeNativeModuleProvider \{$/m);
  assert.doesNotMatch(swift, /@objc|NSObject|NSClassFromString|#selector|import Foundation/);
  assert.match(swift, /names: \[String\] = \["Share"\]/);
  assert.match(swift, /entries: \[BakeNativeModuleEntry\] \{ \[\.module \{ ShareModule\(\) \}\] \}/);
  // The registry a screen takes; the app target's BakeNativeBundleModules.swift shadows it.
  assert.match(
    swift,
    /^public enum BakeNativeBundleModules \{\n  public static var entries: \[BakeNativeModuleEntry\] \{ BakeNativeAppModules\.entries \}\n\n  public static func root\(\) -> BakeNativeModuleRegistry \{ BakeNativeModuleRegistry\(entries: entries\) \}\n\}$/m,
  );
  // macOS: BakeNativeCore.
  assert.match(byPath(registrationFiles('mac', [], { bakenative: '.' }))['Package.swift'], /"BakeNativeCore"/);
  // No module: no module product, an empty list.
  const none = byPath(registrationFiles('ios', [], { bakenative: '../..' }));
  assert.doesNotMatch(none['Package.swift'], /BakeNativeModule[A-Z]/);
  assert.match(none['Sources/BakeNativeAppModules/BakeNativeAppModules.swift'], /names: \[String\] = \[\]/);
});

test('apple, the prebuilt runtime: the host product only, and a bundle that needs more is refused', () => {
  // The app's own copies of the modules (bake add) compile into the registration: nothing but the host.
  const share = {
    name: 'share',
    module: 'Share',
    locked: true,
    files: [{ path: 'Share.ios.swift', text: 'public final class ShareModule {}\n' }],
  };
  const files = byPath(
    registrationFiles('ios', ['Share'], { bakenative: '../bakenative', prebuilt: true, app: [share] }),
  );
  const pkg = files['Package.swift'];
  assert.match(pkg, /\.package\(name: "BakeNative", path: "\.\.\/bakenative"\)/);
  assert.deepEqual(pkg.match(/\.product\(name: "\w+", package: "BakeNative"\)/g), [
    '.product(name: "BakeNativeKit", package: "BakeNative")',
  ]);
  assert.ok(files['Sources/BakeNativeAppModules/App/share/Share.ios.swift']);
  assert.match(
    byPath(registrationFiles('mac', [], { bakenative: '../bakenative', prebuilt: true }))['Package.swift'],
    /"BakeNativeCore"/,
  );
  // A first-party module without a copy in the app is a product of the checkout's package only.
  assert.throws(
    () => registrationFiles('ios', ['Share', 'Linking'], { bakenative: '../bakenative', prebuilt: true }),
    /the prebuilt Apple runtime has the ios host only \(BakeNativeKit\): the bundle uses Linking, Share without a copy in the app: add them with `bake add linking share`.*--bakenative <checkout>/,
  );
  // So is a native view: its glue compiles against the core's headers.
  assert.throws(
    () =>
      registrationFiles('mac', [], {
        bakenative: '../bakenative',
        prebuilt: true,
        views: [{ name: 'Video', unit: { product: 'BakeNativeViewVideo', class: 'VideoView' } }],
      }),
    /the prebuilt Apple runtime has the mac host only \(BakeNativeCore\): the bundle renders the native view Video/,
  );
  // A checkout has both.
  assert.doesNotThrow(() => registrationFiles('ios', ['Share'], { bakenative: '../..' }));
});

test('android: a Gradle module that depends on exactly the used module projects', () => {
  const files = byPath(registrationFiles('android', ['Share']));
  assert.match(files['build.gradle.kts'], /implementation\(project\(":modules-share"\)\)/);
  const kt = files['src/main/kotlin/com/bakenative/generated/BakeNativeAppModules.kt'];
  assert.match(kt, /^package com\.bakenative\.generated$/m);
  assert.match(kt, /listOf\(com\.bakenative\.modules\.share\.ShareModule\(context\)\)/);
  assert.doesNotMatch(byPath(registrationFiles('android', []))['build.gradle.kts'], /modules-share/);
  // The views half carries each view's spec signature: an BakeNativePackage's provides.views.
  assert.match(kt, /val signatures: Map<String, String> = mapOf\(\)/);
  const video = {
    name: 'Video',
    signature: '5d2c7a0e9b1f4c33',
    unit: { project: ':views-video', class: 'com.bakenative.views.video.VideoView' },
  };
  const withView = byPath(registrationFiles('android', [], { views: [video] }))[
    'src/main/kotlin/com/bakenative/generated/BakeNativeAppModules.kt'
  ];
  assert.match(withView, /val names: List<String> = listOf\("Video"\)/);
  assert.match(withView, /val signatures: Map<String, String> = mapOf\("Video" to "5d2c7a0e9b1f4c33"\)/);
});

test("android: the module declares the app's minSdk (bake.config.ts android.minSdk, default 29) and min-sdk holds it", () => {
  const def = byPath(registrationFiles('android', []));
  assert.match(def['build.gradle.kts'], /defaultConfig \{ minSdk = 29 \}/);
  assert.equal(def['min-sdk'], '29\n');
  const raised = byPath(registrationFiles('android', ['Share'], { minSdk: 31 }));
  assert.match(raised['build.gradle.kts'], /defaultConfig \{ minSdk = 31 \}/);
  assert.equal(raised['min-sdk'], '31\n');
  assert.equal(byPath(registrationFiles('ios', [], { bakenative: '..', minSdk: 31 }))['min-sdk'], undefined);
});

test('windows: a crate that links bake-runtime and lists the used modules', () => {
  const files = byPath(registrationFiles('windows', ['Linking'], { bakenative: '../../..' }));
  assert.match(
    files['Cargo.toml'],
    /bake-runtime = \{ path = "\.\.\/\.\.\/\.\.\/native\/rust\/crates\/bake-runtime" \}/,
  );
  assert.match(files['lib.rs'], /MODULES: &\[&str\] = &\["Linking"\];/);
  assert.match(byPath(registrationFiles('windows', [], { bakenative: '..' }))['lib.rs'], /MODULES: &\[&str\] = &\[\];/);
});

test('windows: copied registry modules compile with bake-runtime', () => {
  const mods = ['Linking', 'Share'];
  const specs = new Map(
    mods.map((name) => {
      const path = join(repo, 'registry', 'modules', name.toLowerCase(), name + '.native.ts');
      return [name, parseModuleSpec(readFileSync(path, 'utf8'), path)];
    }),
  );
  const app = mods.map((module) => {
    const name = module.toLowerCase();
    const path = name + '.rs';
    return {
      name,
      module,
      locked: true,
      files: [{ path, text: readFileSync(join(repo, 'registry', 'modules', name, path), 'utf8') }],
    };
  });
  const files = byPath(registrationFiles('windows', [], { bakenative: '..', app, specs }));
  assert.match(files['Cargo.toml'], /bake-runtime = \{ path = "\.\.\/native\/rust\/crates\/bake-runtime" \}/);
  assert.match(files['app/linking/linking.rs'], /impl LinkingSpec for LinkingModule/);
  assert.match(files['app/share/share.rs'], /impl ShareSpec for ShareModule/);
  assert.match(files['lib.rs'], /linking_module\(app_linking::LinkingModule::default\(\)\)/);
  assert.match(files['lib.rs'], /share_module\(app_share::ShareModule::default\(\)\)/);
});

test('deterministic: the same set in any order and with repeats gives the same bytes', () => {
  for (const target of ['ios', 'mac', 'android', 'windows']) {
    const names = FIRST_PARTY_MODULES.filter((n) => FIRST_PARTY[n].targets.includes(target));
    const a = registrationFiles(target, names, { bakenative: '../..' });
    const b = registrationFiles(target, [...names].reverse().concat(names), { bakenative: '../..' });
    assert.deepEqual(a, b, target);
    for (const f of a)
      assert.doesNotMatch(
        f.text,
        /\/Users\/|\/Volumes\/|[A-Z]:\\|\d{4}-\d{2}-\d{2}/,
        `${target} ${f.path}: no absolute path or date`,
      );
  }
});

test('fail closed: unknown modules and modules a host does not implement', () => {
  assert.throws(() => registrationFiles('ios', ['Camera'], { bakenative: '.' }), /Camera is not a first-party module/);
  assert.throws(
    () => registrationFiles('windows', ['Share', 'Clipboard'], { bakenative: '.' }),
    /Clipboard: the windows host does not implement it; Share: the windows host does not implement it/,
  );
  assert.throws(() => registrationFiles('android', ['Linking']), /Linking: the android host does not implement it/);
  assert.throws(() => registrationFiles('ios', []), /needs the BakeNative checkout path/);
  assert.throws(() => registrationFiles('web', []), /no first-party module registration for target web/);
});

test('writeRegistration leaves unchanged files alone', (t) => {
  const dir = tmp(t);
  const files = registrationFiles('ios', ['Share'], { bakenative: '../..' });
  assert.equal(writeRegistration(dir, files).written.length, 3);
  const swift = join(dir, 'Sources/BakeNativeAppModules/BakeNativeAppModules.swift');
  const old = new Date('2020-01-01T00:00:00Z');
  utimesSync(swift, old, old);
  assert.deepEqual(writeRegistration(dir, files), {
    written: [],
    unchanged: [
      'Package.swift',
      'Sources/BakeNativeAppModules/BakeNativeAppModules.swift',
      'BakeNativeBundleModules.swift',
    ],
  });
  assert.equal(statSync(swift).mtimeMs, old.getTime(), 'not rewritten');
  const more = registrationFiles('ios', ['Clipboard', 'Share'], { bakenative: '../..' });
  assert.deepEqual(writeRegistration(dir, more).written.sort(), [
    'Package.swift',
    'Sources/BakeNativeAppModules/BakeNativeAppModules.swift',
  ]);
});

test('bundleModules: the union of several bundles, and old manifests are refused', () => {
  assert.deepEqual(
    bundleModules([
      { file: 'a', manifest: { requires: { modules: ['Share'] } } },
      { file: 'b', manifest: { requires: { modules: ['Clipboard', 'Share'] } } },
    ]),
    ['Clipboard', 'Share'],
  );
  assert.throws(
    () => bundleModules([{ file: 'old/manifest.json', manifest: { requires: {} } }]),
    /old\/manifest\.json has no requires\.modules/,
  );
});

/** `bake build --target <targets> --json` of a fixture app in a temp copy. */
function buildApp(t, name, targets) {
  const root = tmp(t, `bake-native-link-${name}-`);
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  cpSync(join(apps, name, 'src'), join(root, 'src'), { recursive: true });
  // Its registry modules (bake add: native/<name>, the lock) and their targets (bake.config.ts).
  for (const extra of ['native', 'bake-modules.json', 'bake.config.ts']) {
    if (existsSync(join(apps, name, extra))) cpSync(join(apps, name, extra), join(root, extra), { recursive: true });
  }
  const r = spawnSync(process.execPath, [bake, 'build', '--root', root, '--target', targets.join(','), '--json'], {
    cwd: repo,
    encoding: 'utf8',
  });
  let report;
  try {
    report = JSON.parse(r.stdout);
  } catch {
    assert.fail(`${name}: no JSON report\n${r.stdout}\n${r.stderr}`);
  }
  return { root, report };
}

test('bake build records exactly the first-party modules each app uses, and generates their registration', (t) => {
  for (const name of readdirSync(apps).sort()) {
    const text = readFileSync(join(apps, name, 'src/App.tsrx'), 'utf8');
    const header = text.match(/modules:\s*(.+)/)[1].trim();
    const want =
      header === '(none)'
        ? []
        : header
            .split(/[\s,]+/)
            .filter(Boolean)
            .sort();
    const hasOwned = existsSync(join(apps, name, 'native'));
    const wantRuntime = hasOwned ? [] : want;
    const targets = ['ios', 'mac'];
    const { root, report } = buildApp(t, name, targets);
    for (const target of targets) {
      const r = report.targets[target];
      assert.ok(r?.ok, `${name} (${target}): ${(r?.diagnostics ?? []).join('\n')}`);
      const manifest = JSON.parse(readFileSync(join(root, 'dist', target, 'manifest.json'), 'utf8'));
      assert.deepEqual(manifest.requires.modules, wantRuntime, `${name} (${target}) requires.modules`);
      assert.deepEqual(r.registration.modules, wantRuntime);
      if (hasOwned) {
        const nativeMods = [...new Set(Object.keys(manifest.requires.native ?? {}).map((k) => k.split('.')[0]))].sort();
        assert.deepEqual(nativeMods, want, `${name} (${target}) requires.native owned modules`);
      }
      const swift = readFileSync(
        join(root, '.bake/native', target, 'Sources/BakeNativeAppModules/BakeNativeAppModules.swift'),
        'utf8',
      );
      assert.match(
        swift,
        new RegExp(`names: \\[String\\] = \\[${wantRuntime.map((n) => `"${n}"`).join(', ')}\\]`),
        `${name} (${target}) registration`,
      );
    }
  }
});

test('bake native link: the union of several bundles, unchanged on a second run', (t) => {
  const share = buildApp(t, 'share', ['android']);
  const direct = buildApp(t, 'none', ['android']);
  const out = join(share.root, 'host-modules');
  const args = [
    bake,
    'native',
    'link',
    '--root',
    share.root,
    '--target',
    'android',
    '--bundle',
    'dist/android',
    '--bundle',
    join(direct.root, 'dist/android'),
    '--out',
    out,
  ];
  const first = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(first.status, 0, first.stderr);
  // build.gradle.kts, BakeNativeAppModules.kt, min-sdk, BakeNativeBundleModules.kt, the app's Share
  // (native/share, bake add share: copied) and its contract. Owned registry modules are tracked in
  // requires.native (not requires.modules).
  assert.match(first.stdout, /android: no first-party modules; app modules Share \(6 written\)/);
  const second = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.match(second.stdout, /android: no first-party modules; app modules Share \(unchanged\)/);
  // A bundle for another target is refused.
  writeFileSync(join(out, 'x.json'), '{}');
  const wrong = spawnSync(
    process.execPath,
    [bake, 'native', 'link', '--root', share.root, '--target', 'ios', '--bundle', 'dist/android', '--out', out],
    { encoding: 'utf8' },
  );
  assert.notEqual(wrong.status, 0);
  assert.match(wrong.stderr + wrong.stdout, /targets android, not ios/);
});

const spec = (text, name) =>
  parseModuleSpec(`import type { Int, NativeModule } from '@bake-native/core';\n${text}`, `${name}.native.ts`);
const SPECS = new Map([
  [
    'OrderScreen',
    spec('export interface OrderScreen extends NativeModule { setTip(dollars: Int): void }', 'OrderScreen'),
  ],
  [
    'ActivityScreen',
    spec(
      'export interface ActivityScreen extends NativeModule { showDay(day: string, steps: Int): void }',
      'ActivityScreen',
    ),
  ],
  [
    'Analytics',
    spec('export interface Analytics extends NativeModule { track(event: string): Promise<void> }', 'Analytics'),
  ],
]);

test("BakeNativeBundleModules: the app's own modules the bundles call, as typed parameters, with their contracts", () => {
  const appModules = { required: ['OrderScreen', 'Haptics', 'Analytics'], optional: ['ActivityScreen'] };
  const files = byPath(registrationFiles('ios', ['Share'], { bakenative: '.', appModules, specs: SPECS }));
  const swift = files['BakeNativeBundleModules.swift'];
  // Built-ins are the host's: only the app's own, sorted; a required module is a required parameter.
  assert.match(swift, /static var entries: \[BakeNativeModuleEntry\] \{ BakeNativeAppModules\.entries \}/);
  assert.match(
    swift,
    /static func root\(activityScreen: \(any ActivityScreenSpec\)\? = nil, analytics: any AnalyticsSpec, orderScreen: any OrderScreenSpec\) -> BakeNativeModuleRegistry \{\n    let registry = BakeNativeModuleRegistry\(entries: entries\)\n/,
  );
  assert.match(swift, /registry\.register\(contentsOf: modules\.compactMap \{ \$0 \}\)\n    return registry/);
  assert.match(swift, /^import BakeNativeAppModules$/m);
  assert.match(
    swift,
    /^#if canImport\(BakeNativeApple\)\n@_spi\(BakeNativeGenerated\) import BakeNativeApple\n#elseif canImport\(BakeNativeKit\)\n@_spi\(BakeNativeGenerated\) import BakeNativeKit\n#endif$/m,
  );
  assert.doesNotMatch(swift, /Haptics/);
  assert.match(
    files['Sources/BakeNativeAppModules/Specs/OrderScreenSpec.swift'],
    /public protocol OrderScreenSpec: BakeNativeModule \{/,
  );
  assert.match(
    files['Sources/BakeNativeAppModules/Specs/AnalyticsSpec.swift'],
    /func track\(event: String\) async throws/,
  );
  const none = byPath(registrationFiles('mac', [], { bakenative: '.' }))['BakeNativeBundleModules.swift'];
  assert.match(none, /@_spi\(BakeNativeGenerated\) import BakeNativeCore/);
  assert.match(
    none,
    /static func root\(\) -> BakeNativeModuleRegistry \{\n    let registry = BakeNativeModuleRegistry\(entries: entries\)\n    return registry/,
  );
  // Kotlin and Rust: the same registration shape.
  const kt = byPath(registrationFiles('android', [], { appModules, specs: SPECS }));
  assert.match(
    kt['src/main/kotlin/com/bakenative/generated/BakeNativeBundleModules.kt'],
    /fun root\(activityScreen: ActivityScreenSpec\? = null, analytics: AnalyticsSpec, orderScreen: OrderScreenSpec\): List<BakeNativeModule> = listOfNotNull\(activityScreen, analytics, orderScreen\)/,
  );
  assert.match(
    kt['src/main/kotlin/com/bakenative/generated/AnalyticsSpec.kt'],
    /abstract suspend fun track\(event: String\)/,
  );
  const rs = byPath(registrationFiles('windows', [], { bakenative: '.', appModules, specs: SPECS }));
  assert.match(
    rs['bundle_modules.rs'],
    /pub fn root\(activity_screen: Option<impl ActivityScreenSpec>, analytics: impl AnalyticsSpec, order_screen: impl OrderScreenSpec\)/,
  );
  assert.match(rs['lib.rs'], /pub mod analytics_spec;/);
  assert.match(rs['Cargo.toml'], /bake-runtime = \{ path = "\.\/native\/rust\/crates\/bake-runtime" \}/);
  // A module the app calls without a spec is a build error naming the file to write.
  assert.throws(
    () =>
      registrationFiles('ios', [], {
        bakenative: '.',
        appModules: { required: ['Missing'], optional: [] },
        specs: SPECS,
      }),
    /native\.Missing: the app calls this module and there is no spec for it; declare it in native\/missing\/Missing\.native\.ts/,
  );
  assert.deepEqual(
    bundleAppModules([
      { manifest: { requires: { nativeModules: ['B'], optionalNativeModules: ['A', 'B'] } } },
      { manifest: { requires: { nativeModules: ['C'] } } },
      { manifest: { requires: {} } },
    ]),
    { required: ['B', 'C'], optional: ['A'] },
  );
});

test('a typed invoke wrapper and direct host calls survive the build and relink without generated specs', (t) => {
  const root = tmp(t);
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  cpSync(join(apps, 'share/native'), join(root, 'native'), { recursive: true });
  cpSync(join(apps, 'share/bake-modules.json'), join(root, 'bake-modules.json'));
  const entry = join(root, 'src/App.tsx');
  const code = `import { invoke as call, hasNative, NativeModuleRegistry } from '@bake-native/react';
function hello(name: string) { return call<string>('Greeting', 'hello', name); }
export default function App() {
  return <button onClick={() => {
    call('Storage', 'get', 'name');
    NativeModuleRegistry.getEnforcing<{ reset(): void }>('Greeting').reset();
    if (hasNative('Analytics')) call('Analytics', 'track', hello('Ada'));
  }}>Hello</button>;
}`;
  writeFileSync(entry, code);
  const run = (...args) =>
    spawnSync(process.execPath, [bake, ...args, '--root', root, '--target', 'ios'], { encoding: 'utf8' });
  const build = run('build');
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const { requires } = JSON.parse(readFileSync(join(root, 'dist/ios/manifest.json'), 'utf8'));
  assert.deepEqual(requires.nativeModules, ['Greeting']);
  assert.deepEqual(requires.optionalNativeModules, ['Analytics']);
  assert.deepEqual(requires.runtimeCalls, { Analytics: ['track'], Greeting: ['hello', 'reset'] });
  assert.deepEqual(requires.modules, []);
  assert.equal(requires.native, undefined, 'invoke should not link unused Share');
  const link = run('native', 'link');
  assert.equal(link.status, 0, link.stdout + link.stderr);
  assert.ok(!existsSync(join(root, '.bake/native/ios/Sources/BakeNativeAppModules/Specs/GreetingSpec.swift')));
  writeFileSync(entry, code.replace("call<string>('Greeting', 'hello'", "call<string>('Share', 'typo'"));
  const mismatch = run('check');
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /native\.Share\.typo/);
});

test('registry lookups keep required and optional host members in the built manifest', (t) => {
  const root = tmp(t);
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  cpSync(join(apps, 'share/native'), join(root, 'native'), { recursive: true });
  cpSync(join(apps, 'share/bake-modules.json'), join(root, 'bake-modules.json'));
  const entry = join(root, 'src/App.tsx');
  const code = `import { NativeModuleRegistry as Registry, type NativeModule } from '@bake-native/react';
interface Greeter extends NativeModule { hello(name: string): string }
const greeter = Registry.getEnforcing<Greeter>('Greeter');
export default function App() {
  return <button onClick={() => {
    const analytics = Registry.get<{ track(message: string): void }>('Analytics');
    analytics?.track(greeter.hello('Ada'));
    Registry.get<{ capture(): void }>('Camera')?.capture();
  }}>Hello</button>;
}`;
  writeFileSync(entry, code);
  const run = (command) =>
    spawnSync(process.execPath, [bake, command, '--root', root, '--target', 'ios'], { encoding: 'utf8' });
  const build = run('build');
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const { requires } = JSON.parse(readFileSync(join(root, 'dist/ios/manifest.json'), 'utf8'));
  assert.deepEqual(requires.nativeModules, ['Greeter']);
  assert.deepEqual(requires.optionalNativeModules, ['Analytics', 'Camera']);
  assert.deepEqual(requires.runtimeCalls, { Analytics: ['track'], Camera: ['capture'], Greeter: ['hello'] });
  assert.equal(requires.native, undefined);
  writeFileSync(entry, code.replace("'Greeter'", "'Share'"));
  const mismatch = run('check');
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /native\.Share\.hello/);
});

test('a packaged app still declares the host capabilities it calls with invoke', (t) => {
  const root = tmp(t);
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  writeFileSync(
    join(root, 'src/App.tsx'),
    `import { invoke } from '@bake-native/core';
export default function App() {
  return <button onClick={() => invoke('Greeting', 'hello')}>Hello</button>;
}`,
  );
  const check = (requires: string[]) => {
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'sample', bakenative: { package: { requires } } }),
    );
    return spawnSync(process.execPath, [bake, 'check', '--root', root, '--target', 'ios'], { encoding: 'utf8' });
  };
  const missing = check([]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /native\.Greeting.*declared host capability/);
  const provided = check(['Greeting']);
  assert.equal(provided.status, 0, provided.stdout + provided.stderr);
});

test('bake check accepts a host function without a spec and enforces an existing spec on each target', (t) => {
  const root = tmp(t, 'bake-check-spec-');
  mkdirSync(join(root, 'src'));
  writeFileSync(
    join(root, 'src/App.tsrx'),
    "import { useEffect } from 'octane';\nimport { NativeModuleRegistry } from '@bake-native/octane';\n\nexport function App() @{\n  useEffect(() => { NativeModuleRegistry.getEnforcing('Vibration').vibrate([200]); }, []);\n  <p>{'hi'}</p>\n}\n",
  );
  // A junction: a Windows directory symlink needs developer mode.
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const check = (targets) =>
    spawnSync(process.execPath, [bake, 'check', '--root', root, '--target', targets], { encoding: 'utf8' });
  const none = check('ios');
  assert.equal(none.status, 0, none.stdout + none.stderr);
  // A spec alone: the host project implements it (BakeNativeBundleModules.root takes it).
  mkdirSync(join(root, 'native/vibration'), { recursive: true });
  writeFileSync(
    join(root, 'native/vibration/Vibration.native.ts'),
    "import type { NativeModule } from '@bake-native/core';\nexport interface Vibration extends NativeModule {\n  vibrate(pattern: number[]): void;\n}\n",
  );
  const spec = check('ios,android');
  assert.equal(spec.status, 0, spec.stdout + spec.stderr);
  // Implementations next to it: each target the app builds needs one (module-vibration).
  writeFileSync(
    join(root, 'native/vibration/Vibration.kt'),
    'package p\n\nclass VibrationModule : VibrationSpec() {\n    override fun vibrate(pattern: List<Double>) {}\n}\n',
  );
  const partial = check('ios,android');
  assert.equal(partial.status, 1);
  assert.match(partial.stdout, /✓ android/);
  assert.match(partial.stderr, /native\/vibration has no ios implementation .*\(module-vibration\)/);
  // The implementation against the spec, before any compiler (module-spec-vibration): a class
  // that does not implement the contract, then one that lacks a member.
  writeFileSync(
    join(root, 'native/vibration/Vibration.swift'),
    'import BakeNativeKit\n\npublic final class VibrationModule {\n  public func vibrate(pattern: [Double]) {}\n}\n',
  );
  const loose = check('ios');
  assert.equal(loose.status, 1);
  assert.match(
    loose.stderr,
    /no ios implementation file declares a class, struct or actor that conforms to VibrationSpec.*\(module-spec-vibration\)/,
  );
  writeFileSync(
    join(root, 'native/vibration/Vibration.swift'),
    'import BakeNativeKit\n\npublic final class VibrationModule: VibrationSpec {\n  // func vibrate(pattern: [Double]) {} is still to write\n}\n',
  );
  const missing = check('ios');
  assert.equal(missing.status, 1);
  assert.match(
    missing.stderr,
    /Vibration\.vibrate \(function\) is not implemented: the contract declares `func vibrate\(pattern: \[Double\]\) throws`/,
  );
  writeFileSync(
    join(root, 'native/vibration/Vibration.swift'),
    'import BakeNativeKit\n\npublic final class VibrationModule: VibrationSpec {\n  public func vibrate(pattern: [Double]) {}\n}\n',
  );
  const ok = check('ios,android');
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
});

test('the registration drops the generated contracts of modules the bundles no longer call', async (t) => {
  const { mkdtempSync, rmSync, writeFileSync: write, existsSync: exists } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: j } = await import('node:path');
  const { writeRegistration } = await import('../src/native-link.ts');
  const dir = mkdtempSync(j(tmpdir(), 'bake-contracts-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  writeRegistration(dir, [
    { path: 'bundle_modules.rs', text: 'a' },
    { path: 'greeting_spec.rs', text: 'g' },
    { path: 'lib.rs', text: 'l' },
  ]);
  write(j(dir, 'notes_spec.txt'), 'kept: not a contract');
  const r = writeRegistration(dir, [
    { path: 'bundle_modules.rs', text: 'b' },
    { path: 'lib.rs', text: 'l' },
  ]);
  assert.ok(!exists(j(dir, 'greeting_spec.rs')), 'a stale contract is removed');
  assert.ok(r.written.includes('greeting_spec.rs'));
  assert.ok(exists(j(dir, 'lib.rs')) && exists(j(dir, 'notes_spec.txt')));
});

test('a view the app declares itself is compiled and registered by the Apple registration package', async () => {
  const { appViewUnit } = await import('../src/native-link.ts');
  const { viewCatalog } = await import('../src/native-views.ts');
  const { readdirSync: list, existsSync: exists, readFileSync: read } = await import('node:fs');
  const root = join(repo, 'examples/native-view');
  const catalog = viewCatalog(root, {
    support: {},
    packageRoot: join(repo, 'packages/core/src'),
    readFile: (f) => read(f, 'utf8'),
    listDir: list,
    exists,
  });
  const entry = catalog.find((v) => v.name === 'Swatch');
  const unit = appViewUnit(root, entry, 'mac');
  assert.equal(unit.class, 'SwatchView');
  assert.equal(unit.product, 'BakeNativeAppViewSwatch');
  // This app declares an Apple implementation only.
  assert.deepEqual(appViewUnit(root, entry, 'android'), undefined);
  const files = byPath(registrationFiles('mac', [], { bakenative: '../..', views: [{ name: 'Swatch', unit }] }));
  const pkg = files['Package.swift'];
  assert.match(
    pkg,
    /\.target\(name: "SwatchViewJSI", path: "Sources\/AppViews\/Swatch\/JSI", cxxSettings: \[\.unsafeFlags\(viewHeaders\)\]\)/,
  );
  assert.match(
    pkg,
    /\.target\(name: "BakeNativeAppViewSwatchSpec", dependencies: \[\.product\(name: "BakeNativeNativeViews", package: "BakeNative"\), "SwatchViewJSI"\]/,
  );
  assert.match(pkg, /"BakeNativeAppViewSwatch",\n/);
  assert.match(files['Sources/BakeNativeAppModules/BakeNativeAppModules.swift'], /^import BakeNativeAppViewSwatch$/m);
  assert.match(
    files['Sources/BakeNativeAppModules/BakeNativeAppModules.swift'],
    /public static func views\(\) -> \[any BakeNativeNativeViewType\.Type\] \{ \[SwatchView\.self\] \}/,
  );
  for (const p of [
    'Sources/AppViews/SwatchViewJSI.h',
    'Sources/AppViews/Swatch/JSI/SwatchViewJSIApple.cpp',
    'Sources/AppViews/Swatch/JSI/include/SwatchViewJSIApple.h',
    'Sources/AppViews/Swatch/Spec/SwatchViewSpec.swift',
    'Sources/AppViews/Swatch/Spec/SwatchViewInterop.swift',
    'Sources/AppViews/Swatch/View/SwatchView.swift',
  ]) {
    assert.ok(files[p], p);
  }
  // An implementation without a class on the generated base is refused with what to write.
  assert.throws(
    () => appViewUnit(root, { ...entry, build: { apple: { path: 'src' } } }, 'ios'),
    /no ios Swift file declares a class that subclasses SwatchViewSpec/,
  );
});

test('conventional app view folders register native implementations without a package declaration', async (t) => {
  const { appViewUnit } = await import('../src/native-link.ts');
  const { viewCatalog } = await import('../src/native-views.ts');
  const root = tmp(t);
  const put = (file, text) => {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  put(
    'native/views/MediaSurface.native.ts',
    "import type { NativeView } from '@bake-native/core'; export interface MediaSurface extends NativeView {}",
  );
  put(
    'native/views/media-surface/apple/Conventional.swift',
    'public final class Conventional: MediaSurfaceViewSpec {}',
  );
  put('native/views/media-surface/android/Surface.kt', 'package app.media\nclass Surface : MediaSurfaceViewSpec()');
  const read = () =>
    viewCatalog(root, { readFile: (f) => readFileSync(f, 'utf8'), listDir: readdirSync, exists: existsSync })[0];
  const discovered = read();
  const ios = appViewUnit(root, discovered, 'ios');
  const android = appViewUnit(root, discovered, 'android');
  assert.equal(ios?.class, 'Conventional');
  assert.equal(android?.class, 'app.media.Surface');
  const linked = byPath(
    registrationFiles('android', [], {
      views: [{ name: discovered.name, signature: discovered.signature, unit: android }],
    }),
  );
  assert.match(linked['src/main/kotlin/com/bakenative/generated/BakeNativeAppModules.kt'], /app\.media\.Surface\(\)/);

  put('package.json', JSON.stringify({ bakenative: { views: { MediaSurface: { apple: 'ios/existing' } } } }));
  put('ios/existing/Explicit.swift', 'public final class Explicit: MediaSurfaceViewSpec {}');
  const configured = read();
  assert.equal(appViewUnit(root, configured, 'ios')?.class, 'Explicit');
  assert.equal(appViewUnit(root, configured, 'android')?.class, 'app.media.Surface');
});

test('Android registration includes the app view and its Kotlin contract without a native library', async () => {
  const root = join(repo, 'tests/android-runtime-aar');
  const { appViewUnit } = await import('../src/native-link.ts');
  const build = { android: { path: 'native/views/android' } };
  const unit = appViewUnit(root, { source: 'app', file: 'native/views/RuntimeButton.native.ts', build }, 'android');
  const files = byPath(registrationFiles('android', [], { views: [{ name: 'RuntimeButton', unit }] }));
  assert.match(
    files['src/main/kotlin/com/bakenative/generated/BakeNativeAppModules.kt'],
    /listOf\(com\.bakenative\.aarapp\.RuntimeButton\(\)\)/,
  );
  assert.match(
    files['src/main/kotlin/app-views/RuntimeButton/RuntimeButton.kt'],
    /class RuntimeButton : RuntimeButtonViewSpec/,
  );
  const contract = files['src/main/kotlin/app-views/RuntimeButton/RuntimeButtonViewSpec.kt'];
  assert.match(contract, /fun emitButtonAction/);
  assert.doesNotMatch(contract, /kolibri|CalledFromNative/);
  assert.doesNotMatch(files['build.gradle.kts'], /externalNativeBuild|project\(undefined\)/);
  assert.equal(files['src/main/cpp/views.cpp'], undefined);

  assert.throws(
    () =>
      appViewUnit(
        join(repo, 'examples/native-view'),
        { source: 'app', file: 'native/views/Swatch.native.ts', build },
        'android',
      ),
    /Swatch\.native\.ts.*Android.*commands/,
  );
});

test('a props-and-events app view links with the prebuilt Apple host', () => {
  const spec = readViewSpec(
    readFileSync(join(repo, 'tests/android-runtime-aar/native/views/RuntimeButton.native.ts'), 'utf8'),
    'RuntimeButton.native.ts',
  );
  const unit = {
    app: true,
    product: 'BakeNativeAppViewRuntimeButton',
    specModule: 'BakeNativeAppViewRuntimeButtonSpec',
    class: 'RuntimeButtonView',
    spec,
    files: [{ path: 'RuntimeButtonView.swift', text: 'class RuntimeButtonView: RuntimeButtonViewSpec<UIView> {}' }],
  };
  for (const [target, host] of [
    ['ios', 'BakeNativeKit'],
    ['mac', 'BakeNativeCore'],
  ]) {
    const options = { bakenative: '../bakenative', prebuilt: true, views: [{ name: spec.name, unit }] };
    const files = byPath(registrationFiles(target, [], options));
    assert.match(
      files['Package.swift'],
      new RegExp(`name: "${unit.specModule}", dependencies: \\[\\.product\\(name: "${host}"`),
    );
    assert.doesNotMatch(files['Package.swift'], /BakeNativeNativeViews|ViewJSI|interoperabilityMode/);
    assert.match(files['Sources/BakeNativeAppModules/BakeNativeAppModules.swift'], /\[RuntimeButtonView\.self\]/);
    const base = files['Sources/AppViews/RuntimeButton/Spec/RuntimeButtonViewSpec.swift'];
    assert.match(base, /func emitButtonAction/);
    assert.doesNotMatch(base, /installCommands/);
    assert.ok(!Object.keys(files).some((path) => /JSI|Interop/.test(path)));
  }
  const commands = readViewSpec(
    readFileSync(join(repo, 'examples/native-view/native/views/Swatch.native.ts'), 'utf8'),
    'Swatch.native.ts',
  );
  assert.throws(
    () =>
      registrationFiles('ios', [], {
        bakenative: '../bakenative',
        prebuilt: true,
        views: [{ name: commands.name, unit: { ...unit, spec: commands } }],
      }),
    /native view Swatch.*--bakenative <checkout>/,
  );
});

test('iOS and Android registration emit permission fragments and honor iosMinimumOSVersion', async () => {
  const { resolvePermissions } = await import('../src/permissions.ts');
  const permissions = resolvePermissions({
    shared: {
      camera: 'Take photos for reports.',
      notifications: true,
    },
    targets: ['ios', 'android'],
  });
  const iosFiles = byPath(
    registrationFiles('ios', [], {
      bakenative: '../..',
      iosMinimumOSVersion: '17.0',
      permissions,
    }),
  );
  assert.match(iosFiles['Package.swift'], /\.iOS\("17\.0"\)/);
  assert.match(iosFiles['Info.plist.fragment'], /<key>NSCameraUsageDescription<\/key>/);
  assert.match(iosFiles['Info.plist.fragment'], /<string>Take photos for reports\.<\/string>/);

  const androidFiles = byPath(
    registrationFiles('android', [], {
      minSdk: 31,
      permissions,
    }),
  );
  assert.match(androidFiles['src/main/AndroidManifest.xml'], /android\.permission\.CAMERA/);
  assert.match(androidFiles['src/main/AndroidManifest.xml'], /android\.permission\.POST_NOTIFICATIONS/);
  assert.match(androidFiles['src/main/AndroidManifest.xml'], /android\.hardware\.camera/);
});
