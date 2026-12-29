import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import {
  appCustomViewUnits,
  appModuleSources,
  appUnits,
  appViewUnit,
  bundleAppModules,
  bundleModules,
  bundleViews,
  checkoutRelative,
  greenfieldDesktopFiles,
  greenfieldDesktopViewFiles,
  greenfieldHost,
  greenfieldMacFiles,
  greenfieldModuleFiles,
  greenfieldWindowsFiles,
  parseModuleSpec,
  registrationFiles,
  resolvePermissions,
  targetFiles,
  targetNativeDeps,
  writeRegistration,
} from '../src/index.ts';

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const DEMO_SPEC = parseModuleSpec(
  `import type { NativeModule } from '@bake-native/core';
export interface Demo extends NativeModule { ping(): string; }`,
  'Demo.native.ts',
);

describe('native linking and greenfield generation', () => {
  test('bundle manifest collectors and targetFiles filter accurately', () => {
    const manifests = [
      {
        file: 'a.json',
        manifest: {
          requires: {
            modules: ['Clipboard'],
            views: { Video: 'abc' },
            nativeModules: ['Demo', 'RuntimeMod'],
            optionalNativeModules: ['OptMod', 'Demo'],
            runtimeCalls: { RuntimeMod: true },
          },
        },
      },
    ];
    assert.deepEqual(bundleModules(manifests), ['Clipboard']);
    assert.deepEqual(bundleViews(manifests), ['Video']);
    assert.deepEqual(bundleAppModules(manifests), { required: ['Demo'], optional: ['OptMod'] });

    const files = [
      { path: 'Demo.ios.swift' },
      { path: 'Demo.mac.swift' },
      { path: 'DemoTests.swift' },
      { path: 'Demo.kt' },
      { path: 'DemoTest.kt' },
      { path: 'demo.rs' },
      { path: 'demo_test.rs' },
    ];
    assert.deepEqual(
      targetFiles(files, 'ios').map((f) => f.path),
      ['Demo.ios.swift'],
    );
    assert.deepEqual(
      targetFiles(files, 'android').map((f) => f.path),
      ['Demo.kt'],
    );
    assert.deepEqual(
      targetFiles(files, 'windows').map((f) => f.path),
      ['demo.rs'],
    );
  });

  test('registrationFiles generate Apple, Android, and Windows outputs', () => {
    const perms = resolvePermissions({ shared: { camera: 'Scan QR codes' }, targets: ['ios', 'android'] });
    const specs = new Map([['Demo', DEMO_SPEC]]);
    const app = [
      {
        name: 'demo',
        module: 'Demo',
        locked: true,
        files: [
          { path: 'Demo.swift', text: 'public final class DemoModule: DemoSpec { func ping() -> String { "ok" } }' },
          {
            path: 'Demo.kt',
            text: 'package com.example\nclass DemoModule : DemoSpec() { override fun ping() = "ok" }',
          },
          { path: 'demo.rs', text: 'pub struct DemoModule;\nimpl DemoSpec for DemoModule {}' },
        ],
      },
    ];

    const ios = registrationFiles('ios', { bakenative: '../..', app, specs, permissions: perms });
    assert.ok(ios.some((f) => f.path === 'Package.swift'));
    assert.ok(ios.some((f) => f.path === 'Info.plist.fragment' && f.text.includes('NSCameraUsageDescription')));

    const android = registrationFiles('android', { app, specs, permissions: perms, minSdk: 30 });
    assert.ok(android.some((f) => f.path === 'build.gradle.kts' && f.text.includes('minSdk = 30')));
    assert.ok(android.some((f) => f.path === 'src/main/AndroidManifest.xml' && f.text.includes('CAMERA')));

    const win = registrationFiles('windows', { bakenative: '../..', app, specs, desktopHost: true });
    assert.ok(win.some((f) => f.path === 'Cargo.toml'));
    assert.ok(win.some((f) => f.path === 'gpui/modules.rs'));
    assert.ok(win.some((f) => f.path === 'gpui/registry.rs'));
  });

  test('writeRegistration is idempotent and cleans stale app sources and contracts', () => {
    const out = tempDir('bake-codegen-link-');
    const first = writeRegistration(out, [
      { path: 'Sources/BakeNativeAppModules/App/a/A.swift', text: '// a\n' },
      { path: 'Sources/BakeNativeAppModules/Specs/ASpec.swift', text: '// spec a\n' },
      { path: 'BakeNativeBundleModules.swift', text: '// bundle\n' },
    ]);
    assert.equal(first.written.length, 3);
    const second = writeRegistration(out, [
      { path: 'Sources/BakeNativeAppModules/App/a/A.swift', text: '// a\n' },
      { path: 'Sources/BakeNativeAppModules/Specs/ASpec.swift', text: '// spec a\n' },
      { path: 'BakeNativeBundleModules.swift', text: '// bundle\n' },
    ]);
    assert.deepEqual(second.written, []);
    assert.equal(second.unchanged.length, 3);

    // Removing A removes its stale source; removing a contract from a contract dir cleans it too
    writeRegistration(out, [
      { path: 'Sources/BakeNativeAppModules/Specs/BSpec.swift', text: '// spec b\n' },
      { path: 'BakeNativeBundleModules.swift', text: '// bundle\n' },
    ]);
    assert.equal(existsSync(join(out, 'Sources/BakeNativeAppModules/App/a/A.swift')), false);
    assert.equal(existsSync(join(out, 'Sources/BakeNativeAppModules/Specs/ASpec.swift')), false);
    assert.equal(existsSync(join(out, 'Sources/BakeNativeAppModules/Specs/BSpec.swift')), true);
  });

  test('greenfield host detection and file generation', () => {
    const root = tempDir('bake-codegen-gf-');
    mkdirSync(join(root, 'ios'), { recursive: true });
    writeFileSync(join(root, 'ios/project.yml'), 'path: .bake/native/ios/greenfield\n.bake/native/bakenative\n');
    assert.equal(greenfieldHost(root, 'ios'), 'prebuilt-ios');
    assert.equal(greenfieldHost(root, 'android'), null);

    const specs = new Map([['Demo', DEMO_SPEC]]);
    const iosFiles = greenfieldModuleFiles(
      'ios',
      [
        {
          name: 'demo',
          module: 'Demo',
          locked: true,
          files: [{ path: 'Demo.swift', text: 'public final class DemoModule: DemoSpec {}' }],
        },
      ],
      specs,
    );
    assert.ok(iosFiles.some((f) => f.path === 'Registry.swift' && f.text.includes('DemoModule()')));

    assert.equal(greenfieldDesktopFiles('windows', [], specs)[0]!.path, 'gpui/registry.rs');
    const desktopViews = greenfieldDesktopViewFiles([
      {
        name: 'custom-box',
        module: 'CustomBox',
        files: [{ path: 'box.rs', text: 'pub fn definition() -> ViewDefinition { todo!() }' }],
      },
    ]);
    const viewsRs = desktopViews.find((f) => f.path === 'gpui/views.rs')!;
    assert.match(viewsRs.text, /view_0::definition\(\)/);
    // A view that renders with renderer elements on the desktop registers no Rust view there.
    const portable = greenfieldDesktopViewFiles([
      { name: 'markdown', module: 'Markdown', files: [{ path: 'markdown.portable.tsx', text: '' }] },
    ]);
    assert.deepEqual(
      portable.map((f) => f.path),
      ['gpui/views.rs'],
    );
    assert.doesNotMatch(portable[0]!.text, /definition/);
    assert.equal(readFileSync(join(root, 'ios/project.yml'), 'utf8').includes('greenfield'), true);
  });

  test('Android passes Context through explicit Kotlin constructors, including an injected factory', () => {
    for (const modifier of ['internal ', 'public ', '']) {
      const text = `package com.acme
class DemoModule ${modifier}constructor(
    context: Context,
    makePlayer: () -> Player,
) : DemoSpec() {
    constructor(context: Context) : this(context, ::Player)
}`;
      const app = [{ name: 'demo', module: 'Demo', locked: true, files: [{ path: 'Demo.kt', text }] }];
      const specs = new Map([['Demo', DEMO_SPEC]]);
      const files = greenfieldModuleFiles('android', app, specs);
      const embedded = registrationFiles('android', { bakenative: '../..', app, specs });
      const call = /com\.acme\.DemoModule\(context\)/;
      assert.match(files.find((f) => f.path === 'Registry.kt')!.text, call);
      assert.match(embedded.find((f) => f.path.endsWith('/BakeNativeAppModules.kt'))!.text, call);
    }
    const text = 'class DemoModule internal constructor() : DemoSpec() { fun attach(context: Context) {} }';
    const [unit] = appUnits('android', [{ name: 'demo', module: 'Demo', files: [{ path: 'Demo.kt', text }] }]);
    assert.equal(unit!.context, false);
  });

  test('appUnits, appCustomViewUnits, appViewUnit, targetNativeDeps, and desktop greenfield outputs', () => {
    const androidUnits = appUnits('android', [
      {
        name: 'demo',
        module: 'Demo',
        locked: true,
        files: [
          {
            path: 'Demo.kt',
            text: 'package com.acme.demo\nclass DemoModule(private val context: Context) : DemoSpec() {}',
          },
        ],
      },
    ]);
    assert.equal(androidUnits[0]!.class, 'com.acme.demo.DemoModule');
    assert.equal(androidUnits[0]!.context, true);

    assert.throws(
      () =>
        appUnits('android', [
          { name: 'bad', module: 'Bad', locked: true, files: [{ path: 'Bad.kt', text: 'class WrongName {}' }] },
        ]),
      /no Kotlin file declares class BadModule/,
    );
    assert.throws(
      () =>
        appUnits('windows', [
          {
            name: 'two',
            module: 'Two',
            locked: true,
            files: [
              { path: 'a.rs', text: '' },
              { path: 'b.rs', text: '' },
            ],
          },
        ]),
      /one Rust file per module/,
    );
    assert.throws(
      () => appUnits('ios', [{ name: 'missing', module: 'Missing', locked: true, files: [] }]),
      /has no ios implementation/,
    );

    // Custom view units skip locked built-ins (CameraView) and catch missing classes
    const customUnits = appCustomViewUnits('ios', [
      {
        name: 'camera-view',
        module: 'CameraView',
        locked: true,
        files: [{ path: 'CameraView.swift', text: 'class CameraView {}' }],
      },
      {
        name: 'spark',
        module: 'Spark',
        locked: false,
        files: [{ path: 'Spark.swift', text: 'public final class SparkView {}' }],
      },
    ]);
    assert.deepEqual(
      customUnits.map((u) => u.class),
      ['SparkView'],
    );
    assert.throws(
      () =>
        appCustomViewUnits('ios', [
          { name: 'broken', module: 'Broken', locked: false, files: [{ path: 'Broken.swift', text: 'struct X {}' }] },
        ]),
      /no Swift file declares class BrokenView/,
    );

    // appViewUnit rejects Android views with commands and missing implementation dirs
    const root = tempDir('bake-codegen-view-unit-');
    mkdirSync(join(root, 'native/views/box/ios'), { recursive: true });
    writeFileSync(
      join(root, 'native/views/Box.native.ts'),
      `import type { NativeView } from '@bake-native/core';
export interface Box extends NativeView { ping(): Promise<void>; }\n`,
    );
    assert.throws(
      () =>
        appViewUnit(
          root,
          {
            source: 'app',
            file: 'native/views/Box.native.ts',
            build: { android: { path: 'native/views/box/android' } },
          },
          'android',
        ),
      /app-declared Android native views cannot declare commands/,
    );
    assert.throws(
      () =>
        appViewUnit(
          root,
          { source: 'app', file: 'native/views/Box.native.ts', build: { apple: { path: 'native/views/box/missing' } } },
          'ios',
        ),
      /does not exist/,
    );
    writeFileSync(join(root, 'native/views/box/ios/Box.swift'), 'final class NotASubclass {}');
    assert.throws(
      () =>
        appViewUnit(
          root,
          { source: 'app', file: 'native/views/Box.native.ts', build: { apple: { path: 'native/views/box/ios' } } },
          'ios',
        ),
      /subclasses BoxViewSpec/,
    );

    // targetNativeDeps, appModuleSources, checkoutRelative, greenfieldMacFiles, greenfieldWindowsFiles
    const deps = targetNativeDeps('ios', [
      {
        name: 'demo',
        module: 'Demo',
        files: [{ path: 'Demo.swift', text: '' }],
        deps: { apple: { frameworks: ['AVFoundation'], packages: [], binaryTargets: [] } },
      },
    ]);
    assert.deepEqual(deps.modules.apple.frameworks, ['AVFoundation']);

    mkdirSync(join(root, 'native/demo'), { recursive: true });
    writeFileSync(join(root, 'native/demo/Demo.swift'), 'public final class DemoModule: DemoSpec {}\n');
    const sources = appModuleSources(
      [{ name: 'demo', module: 'Demo', dir: join(root, 'native/demo'), files: [{ path: 'Demo.swift' }] }],
      root,
      'ios',
    );
    assert.equal(sources[0]!.files[0]!.text.includes('DemoModule'), true);
    const checkoutDir = join(root, 'checkout');
    mkdirSync(checkoutDir, { recursive: true });
    assert.equal(checkoutRelative(join(root, 'out/nested'), checkoutDir), '../../checkout');

    const specs = new Map([['Demo', DEMO_SPEC]]);
    const macUnits = appUnits('mac', [
      { name: 'demo', module: 'Demo', locked: true, files: [{ path: 'Demo.swift', text: 'class DemoModule {}' }] },
    ]);
    const macFiles = greenfieldMacFiles(macUnits, specs);
    assert.ok(macFiles.some((f) => f.path === 'gpui/swift/Registry.swift' && f.text.includes('DemoModule()')));
    assert.ok(macFiles.some((f) => f.path === 'gpui/registry.rs' && f.text.includes('swift_module(0, "Demo"')));

    const winUnits = appUnits('windows', [
      { name: 'demo', module: 'Demo', locked: true, files: [{ path: 'demo.rs', text: 'pub struct DemoModule;' }] },
    ]);
    const winFiles = greenfieldWindowsFiles(winUnits, specs);
    assert.ok(winFiles.some((f) => f.path === 'gpui/demo_spec.rs' && f.text.includes('pub trait DemoSpec')));
    assert.ok(
      winFiles.some((f) => f.path === 'gpui/registry.rs' && f.text.includes('app_demo::DemoModule::default()')),
    );
  });
});

for (const target of ['mac', 'windows']) {
  test(target + ' links an opted-in frame provider into the source host', () => {
    const path = target === 'mac' ? 'Demo.swift' : 'demo.rs';
    const registry = (text: string) => {
      const units = appUnits(target, [{ name: 'demo', module: 'Demo', files: [{ path, text }] }]);
      return greenfieldDesktopFiles(target, units, new Map([['Demo', DEMO_SPEC]])).find(
        (file) => file.path === 'gpui/registry.rs',
      )!.text;
    };
    assert.doesNotMatch(registry('// no frames'), /linked_surface/);
    const linked = registry('// bake:desktop-surface-v1\n');
    assert.match(linked, /bake_host_gpui::plugin::linked_surface/);
    for (const part of ['name', 'open', 'read', 'close']) {
      assert.ok(linked.includes('bake_surface_Demo_v1_' + part), part);
    }
  });
}
