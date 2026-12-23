// Registration of an app's own views and permissions on each host.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { readViewSpec, registrationFiles } from '@bake-native/codegen';
import { bake, byPath, repo, tmp } from './native-link-support.ts';

test('a view the app declares itself is compiled and registered by the Apple registration package', async () => {
  const { appViewUnit } = await import('@bake-native/codegen');
  const { viewCatalog } = await import('@bake-native/codegen');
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
  const { appViewUnit } = await import('@bake-native/codegen');
  const { viewCatalog } = await import('@bake-native/codegen');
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
  const { appViewUnit } = await import('@bake-native/codegen');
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
  const { resolvePermissions } = await import('@bake-native/codegen');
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
