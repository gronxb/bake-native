// First-party module registration (@bake-native/codegen, `bake native link`): the generated files
// per host family, their determinism, and the modules `bake build` records in manifest.json
// `requires.modules` for the fixture apps in tests/native-modules/apps (`// modules:` header).
import assert from 'node:assert/strict';
import { readFileSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { bundleModules, parseModuleSpec, registrationFiles, writeRegistration } from '@bake-native/codegen';
import { bake, byPath, repo, tmp } from './native-link-support.ts';

test('apple: a SwiftPM package that depends on the host, which has the built-in modules', () => {
  const files = byPath(registrationFiles('ios', { bakenative: '../..' }));
  assert.deepEqual(Object.keys(files), [
    'Package.swift',
    'Sources/BakeNativeAppModules/BakeNativeAppModules.swift',
    'BakeNativeBundleModules.swift',
  ]);
  const pkg = files['Package.swift'];
  assert.match(pkg, /\.package\(name: "BakeNative", path: "\.\.\/\.\."\)/);
  assert.match(pkg, /\.product\(name: "BakeNativeKit", package: "BakeNative"\)/);
  assert.doesNotMatch(pkg, /BakeNativeModule[A-Z]/);
  const swift = files['Sources/BakeNativeAppModules/BakeNativeAppModules.swift'];
  // A plain enum the app passes to the host view: no Objective-C, no lookup by name.
  assert.match(swift, /^public enum BakeNativeAppModules: BakeNativeModuleProvider \{$/m);
  assert.doesNotMatch(swift, /@objc|NSObject|NSClassFromString|#selector|import Foundation/);
  assert.match(swift, /names: \[String\] = \[\]/);
  assert.match(swift, /entries: \[BakeNativeModuleEntry\] \{ \[\] \}/);
  // The registry a screen takes; the app target's BakeNativeBundleModules.swift shadows it.
  assert.match(
    swift,
    /^public enum BakeNativeBundleModules \{\n  public static var entries: \[BakeNativeModuleEntry\] \{ BakeNativeAppModules\.entries \}\n\n  public static func root\(\) -> BakeNativeModuleRegistry \{ BakeNativeModuleRegistry\(entries: entries\) \}\n\}$/m,
  );
  // macOS: BakeNativeCore.
  assert.match(byPath(registrationFiles('mac', { bakenative: '.' }))['Package.swift'], /"BakeNativeCore"/);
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
    registrationFiles('ios', { bakenative: '../bakenative', prebuilt: true, app: [share] }),
  );
  const pkg = files['Package.swift'];
  assert.match(pkg, /\.package\(name: "BakeNative", path: "\.\.\/bakenative"\)/);
  assert.deepEqual(pkg.match(/\.product\(name: "\w+", package: "BakeNative"\)/g), [
    '.product(name: "BakeNativeKit", package: "BakeNative")',
  ]);
  assert.ok(files['Sources/BakeNativeAppModules/App/share/Share.ios.swift']);
  assert.match(
    byPath(registrationFiles('mac', { bakenative: '../bakenative', prebuilt: true }))['Package.swift'],
    /"BakeNativeCore"/,
  );
  // A view with commands is not in it: its glue compiles against the core's headers.
  assert.throws(
    () =>
      registrationFiles('mac', {
        bakenative: '../bakenative',
        prebuilt: true,
        views: [{ name: 'Player', unit: { app: true, spec: { commands: [{ name: 'play' }] } } }],
      }),
    /the prebuilt Apple runtime has the mac host only \(BakeNativeCore\): the app has the native view Player with commands/,
  );
  // A checkout has both.
  assert.doesNotThrow(() => registrationFiles('ios', { bakenative: '../..' }));
});

test("android: the registration lists the app's modules and views, and brings an installed module's permission", () => {
  const MODULES = 'src/main/kotlin/com/bakenative/generated/BakeNativeAppModules.kt';
  const none = byPath(registrationFiles('android'));
  assert.match(none[MODULES], /^package com\.bakenative\.generated$/m);
  assert.match(none[MODULES], /val names: List<String> = listOf\(\)/);
  assert.match(none[MODULES], /val signatures: Map<String, String> = mapOf\(\)/);
  assert.equal(none['src/main/AndroidManifest.xml'], undefined);
  // The views half carries each view's spec signature: an BakeNativePackage's provides.views.
  const swatch = { name: 'Swatch', signature: '5d2c7a0e9b1f4c33', unit: { app: true, class: 'p.SwatchView', files: [] } };
  const withView = byPath(registrationFiles('android', { views: [swatch] }))[MODULES];
  assert.match(withView, /val names: List<String> = listOf\("Swatch"\)/);
  assert.match(withView, /val signatures: Map<String, String> = mapOf\("Swatch" to "5d2c7a0e9b1f4c33"\)/);
  // Reading the network state needs a permission that shows no prompt: the module brings it.
  const network = (module) => ({
    name: module.toLowerCase(),
    module,
    locked: true,
    files: [{ path: `${module}.kt`, text: `package p\nclass ${module}Module(c: Context)\n` }],
  });
  const manifest = (module) =>
    byPath(registrationFiles('android', { app: [network(module)] }))['src/main/AndroidManifest.xml'];
  assert.match(manifest('Network'), /android\.permission\.ACCESS_NETWORK_STATE/);
  assert.equal(manifest('KvStorage'), undefined);
});

test("android: the module declares the app's minSdk (bake.config.ts android.minSdk, default 28) and min-sdk holds it", () => {
  const def = byPath(registrationFiles('android'));
  assert.match(def['build.gradle.kts'], /defaultConfig \{ minSdk = 28 \}/);
  assert.equal(def['min-sdk'], '28\n');
  const raised = byPath(registrationFiles('android', { minSdk: 31 }));
  assert.match(raised['build.gradle.kts'], /defaultConfig \{ minSdk = 31 \}/);
  assert.equal(raised['min-sdk'], '31\n');
  assert.equal(byPath(registrationFiles('ios', { bakenative: '..', minSdk: 31 }))['min-sdk'], undefined);
});

test('windows: a crate that links bake-runtime', () => {
  const files = byPath(registrationFiles('windows', { bakenative: '../../..' }));
  assert.match(
    files['Cargo.toml'],
    /bake-runtime = \{ path = "\.\.\/\.\.\/\.\.\/native\/rust\/crates\/bake-runtime" \}/,
  );
  assert.match(files['lib.rs'], /MODULES: &\[&str\] = &\[\];/);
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
  const files = byPath(registrationFiles('windows', { bakenative: '..', app, specs }));
  assert.match(files['Cargo.toml'], /bake-runtime = \{ path = "\.\.\/native\/rust\/crates\/bake-runtime" \}/);
  assert.match(files['app/linking/linking.rs'], /impl LinkingSpec for LinkingModule/);
  assert.match(files['app/share/share.rs'], /impl ShareSpec for ShareModule/);
  assert.match(files['lib.rs'], /linking_module\(app_linking::LinkingModule::default\(\)\)/);
  assert.match(files['lib.rs'], /share_module\(app_share::ShareModule::default\(\)\)/);
});

test('deterministic: the same modules in any order give the same bytes, without a path or a date', () => {
  const file = { ios: 'swift', mac: 'swift', android: 'kt', windows: 'rs' };
  const text = { swift: 'public final class XModule {}\n', kt: 'package p\nclass XModule\n', rs: 'pub struct XModule;\n' };
  for (const [target, ext] of Object.entries(file)) {
    const app = ['Alpha', 'Beta'].map((module) => ({
      name: module.toLowerCase(),
      module,
      locked: true,
      files: [{ path: `${module}.${ext}`, text: text[ext].replace('X', module) }],
    }));
    const a = registrationFiles(target, { bakenative: '../..', app });
    assert.deepEqual(a, registrationFiles(target, { bakenative: '../..', app: [...app].reverse() }), target);
    for (const f of a)
      assert.doesNotMatch(
        f.text,
        /\/Users\/|\/Volumes\/|[A-Z]:\\|\d{4}-\d{2}-\d{2}/,
        `${target} ${f.path}: no absolute path or date`,
      );
  }
});

test('fail closed: no checkout path, and a target without a native host', () => {
  assert.throws(() => registrationFiles('ios'), /needs the BakeNative checkout path/);
  assert.throws(() => registrationFiles('web'), /no native registration for target web/);
});

test('writeRegistration leaves unchanged files alone', (t) => {
  const dir = tmp(t);
  const files = registrationFiles('ios', { bakenative: '../..' });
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
  const app = [
    { name: 'echo', module: 'Echo', locked: true, files: [{ path: 'Echo.swift', text: 'public final class EchoModule {}\n' }] },
  ];
  const more = registrationFiles('ios', { bakenative: '../..', app });
  assert.deepEqual(writeRegistration(dir, more).written.sort(), [
    'Sources/BakeNativeAppModules/App/echo/Echo.swift',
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
