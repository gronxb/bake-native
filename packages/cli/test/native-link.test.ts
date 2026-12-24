// First-party module registration (@bake-native/codegen, `bake native link`): the generated files
// per host family, their determinism, and the modules `bake build` records in manifest.json
// `requires.modules` for the fixture apps in tests/native-modules/apps (`// modules:` header).
import assert from 'node:assert/strict';
import { readFileSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { FIRST_PARTY_MODULES } from '@bake-native/compiler';
import { FIRST_PARTY, bundleModules, moduleUnits, parseModuleSpec, registrationFiles, writeRegistration } from '@bake-native/codegen';
import { bake, byPath, repo, tmp } from './native-link-support.ts';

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

test("android: the module declares the app's minSdk (bake.config.ts android.minSdk, default 28) and min-sdk holds it", () => {
  const def = byPath(registrationFiles('android', []));
  assert.match(def['build.gradle.kts'], /defaultConfig \{ minSdk = 28 \}/);
  assert.equal(def['min-sdk'], '28\n');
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
