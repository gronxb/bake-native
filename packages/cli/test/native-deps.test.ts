// Native dependencies of app modules and views (@bake-native/codegen, `<Name>.native.json`): the
// manifest's checks (fail closed with the line and a supported alternative), merging across
// modules, the generated units (Package.swift, build.gradle.kts, Cargo.toml), the Package.resolved
// pin of a SwiftPM `from` and the `bake package` thirdParty check.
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
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, onTestFinished } from 'vitest';
import {
  CARGO_PATCHES,
  NativeDepsError,
  appModules,
  mergeNativeDeps,
  moduleItem,
  nativeDepComponents,
  packageDepIssues,
  readNativeDeps,
  readViewSpec,
  registrationFiles,
  targetNativeDeps,
  unpinnedPackages,
} from '@bake-native/codegen';
import { rangeAccepts } from '../dist/internal.js';

const CHECKSUM = 'a'.repeat(64);

/** An app with native/<name>/<Module>.native.ts and its `<Module>.native.json` (`deps`). */
function app(t, deps, { name = 'core', module = 'Core', files = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bake-native-deps-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'native', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${module}.native.ts`), `export interface ${module} extends NativeModule { ping(): void }\n`);
  if (deps !== undefined)
    writeFileSync(
      join(dir, `${module}.native.json`),
      typeof deps === 'string' ? deps : `${JSON.stringify(deps, null, 2)}\n`,
    );
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    if (text === null) mkdirSync(join(dir, path), { recursive: true });
    else writeFileSync(join(dir, path), text);
  }
  return { root, dir, spec: join(dir, `${module}.native.ts`) };
}

const findings = (fn) => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof NativeDepsError, e.stack);
    return e.findings;
  }
  assert.fail('expected a NativeDepsError');
};

const FULL = {
  apple: {
    packages: [
      {
        url: 'https://github.com/RevenueCat/purchases-ios.git',
        exact: '5.3.0',
        products: ['RevenueCat'],
        license: 'MIT',
      },
      {
        url: 'https://github.com/apple/swift-collections',
        from: '1.1.0',
        products: ['DequeModule', 'OrderedCollections'],
        license: 'Apache-2.0',
      },
    ],
    binaryTargets: [
      {
        name: 'CoreClient',
        path: 'frameworks/CoreClient.xcframework',
        version: '2.0.0',
        license: 'LicenseRef-Proprietary',
        licenseFile: 'LICENSE.txt',
      },
      {
        name: 'Remote',
        url: 'https://example.com/Remote.xcframework.zip',
        checksum: CHECKSUM,
        license: 'BSD-3-Clause',
      },
    ],
    frameworks: ['AVFoundation'],
  },
  android: {
    maven: [{ coordinate: 'com.google.android.play:review:2.0.2', license: 'Apache-2.0' }],
    jniLibs: { name: 'core-client-jni', path: 'jniLibs', license: 'LicenseRef-Proprietary' },
    sources: ['generated'],
  },
  windows: {
    crates: {
      uniffi: { version: '0.28.3', features: ['tokio'], license: 'MPL-2.0' },
      'core-client': { path: 'rust', license: 'LicenseRef-Proprietary' },
    },
  },
};
const FULL_FILES = {
  'frameworks/CoreClient.xcframework': null,
  'LICENSE.txt': 'Copyright the app.\n',
  'jniLibs/arm64-v8a/libcore_client.so': 'ELF',
  'generated/Bindings.kt': 'package uniffi.core\n',
  'rust/Cargo.toml': '[package]\nname = "core-client"\n',
  'rust/src/lib.rs': 'pub fn f() {}\n',
};

test('native deps: a manifest with every kind of dependency reads, with paths in the app', (t) => {
  const a = app(t, FULL, { files: FULL_FILES });
  const d = readNativeDeps(a.root, a.spec);
  assert.equal(d.file, 'native/core/Core.native.json');
  assert.deepEqual(
    d.apple.packages.map((p) => [p.identity, p.version, p.products]),
    [
      ['purchases-ios', '5.3.0', ['RevenueCat']],
      ['swift-collections', '1.1.0', ['DequeModule', 'OrderedCollections']],
    ],
  );
  assert.equal(d.apple.binaryTargets[0].path, join(a.dir, 'frameworks/CoreClient.xcframework'));
  assert.equal(d.apple.binaryTargets[0].licenseText, 'Copyright the app.\n');
  assert.deepEqual(
    d.android.maven.map((m) => [m.group, m.artifact, m.version]),
    [['com.google.android.play', 'review', '2.0.2']],
  );
  assert.equal(d.android.jniLibs.path, join(a.dir, 'jniLibs'));
  assert.deepEqual(
    d.windows.crates.map((c) => [c.name, c.version, c.path && 'path']),
    [
      ['uniffi', '0.28.3', null],
      ['core-client', null, 'path'],
    ],
  );
  assert.equal(readNativeDeps(a.root, join(a.dir, 'Other.native.ts')), null, 'no manifest: no dependencies');
});

test('native deps: every dependency needs an SPDX license, and the message says how to add one', (t) => {
  const a = app(t, {
    android: { maven: [{ coordinate: 'com.example:sdk:1.2.3' }] },
    windows: { crates: { serde: { version: '1.0.0', license: 'MIT, maybe' } } },
  });
  const [missing, wrong] = findings(() => readNativeDeps(a.root, a.spec));
  assert.match(
    missing.message,
    /android\.maven\[0\]: "license" is required: the SPDX id of its license, e\.g\. "MIT", "Apache-2\.0" or "LicenseRef-Proprietary" for your own code\. The build lists it in THIRD_PARTY_NOTICES \(native-deps\)$/,
  );
  assert.equal(missing.file, 'native/core/Core.native.json');
  assert.match(wrong.message, /"MIT, maybe" is not an SPDX expression/);
});

test('native deps: versions are exact (Maven, crates) or SwiftPM exact / from; remote binaries carry a checksum', (t) => {
  const bad = {
    apple: {
      packages: [
        { url: 'https://github.com/a/b', exact: '1.0.0', from: '1.0.0', products: ['B'], license: 'MIT' },
        { url: 'https://github.com/a/c', exact: '1.0', products: ['C'], license: 'MIT' },
        { url: 'http://github.com/a/d', from: '1.0.0', products: [], license: 'MIT' },
      ],
      binaryTargets: [{ name: 'Remote', url: 'https://example.com/R.zip', license: 'MIT' }],
    },
    android: {
      maven: ['1.+', 'latest.release', '[1.0,2.0)', '1.2.+'].map((v) => ({
        coordinate: `com.example:sdk:${v}`,
        license: 'MIT',
      })),
    },
    windows: { crates: { serde: { version: '^1.0', license: 'MIT' } } },
  };
  const a = app(t, bad);
  const messages = findings(() => readNativeDeps(a.root, a.spec)).map((f) => f.message);
  const has = (re) =>
    assert.ok(
      messages.some((m) => re.test(m)),
      `${re} in\n${messages.join('\n')}`,
    );
  has(/apple\.packages\[0\]: give exactly one of "exact" \(a version, reproducible by itself\) or "from"/);
  has(/apple\.packages\[1\]: "exact" must be a version x\.y\.z, not "1\.0"/);
  has(/apple\.packages\[2\]: "url" must be the package's https:\/\/ or git@ URL/);
  has(/apple\.packages\[2\]: "products" lists the package's products/);
  has(/a remote binary target needs its "checksum" \(swift package compute-checksum <zip>\)/);
  for (const v of ['1.+', 'latest.release', '[1.0,2.0)', '1.2.+'])
    has(
      new RegExp(
        `com\\.example:sdk:${v.replace(/[.+[\](),]/g, '\\$&')} is not an exact version\\. Instead: pin one version`,
      ),
    );
  has(/windows\.crates\.serde: "version" must be an exact x\.y\.z, not "\^1\.0"; the build pins it \(=x\.y\.z\)/);
});

test("native deps: a Maven coordinate may name a classifier and an artifact type (UniFFI's JNA: @aar)", (t) => {
  const a = app(t, {
    android: {
      maven: [
        { coordinate: 'net.java.dev.jna:jna:5.17.0@aar', license: 'Apache-2.0 OR LGPL-2.1-or-later' },
        { coordinate: 'com.example:native:1.0.0:arm64@so', license: 'MIT' },
      ],
    },
  });
  const d = readNativeDeps(a.root, a.spec);
  assert.deepEqual(
    d.android.maven.map((m) => [m.key, m.version, m.type]),
    [
      ['net.java.dev.jna:jna', '5.17.0', 'aar'],
      ['com.example:native:arm64', '1.0.0', 'so'],
    ],
  );
  const gradle = byPath(registrationFiles('android', { app: [unit(d)], out: join(a.root, '.bake/native/android') }))[
    'build.gradle.kts'
  ];
  assert.match(
    gradle,
    /\n    implementation\("net\.java\.dev\.jna:jna:5\.17\.0@aar"\)\n    implementation\("com\.example:native:1\.0\.0:arm64@so"\)\n\}/,
  );
  assert.deepEqual(targetNativeDeps('android', [unit(d)]).libraries[0], {
    name: 'net.java.dev.jna:jna',
    version: '5.17.0',
    license: 'Apache-2.0 OR LGPL-2.1-or-later',
    text: '',
    url: '',
    kind: 'Maven artifact',
    at: { file: 'native/core/Core.native.json', line: 5 },
  });
  // The version stays exact, and the notation is Gradle's.
  const bad = app(t, {
    android: {
      maven: ['net.java.dev.jna:jna:5.+@aar', 'net.java.dev.jna:jna@aar', 'a:b:1.0.0@'].map((coordinate) => ({
        coordinate,
        license: 'MIT',
      })),
    },
  });
  const messages = findings(() => readNativeDeps(bad.root, bad.spec)).map((f) => f.message);
  assert.match(messages[0], /net\.java\.dev\.jna:jna:5\.\+@aar is not an exact version/);
  assert.match(messages[1], /"coordinate" is group:artifact:version, with an optional :classifier and @type/);
  assert.match(messages[2], /"coordinate" is group:artifact:version/);
});

test("native deps: the finding is at the key's line", (t) => {
  const text =
    '{\n  "android": {\n    "maven": [\n      { "coordinate": "com.example:sdk:1.+", "license": "MIT" }\n    ]\n  }\n}\n';
  const a = app(t, text);
  const [f] = findings(() => readNativeDeps(a.root, a.spec));
  assert.equal(f.line, 4);
});

test('native deps: paths stay in the app and exist; CocoaPods and unknown keys are refused', (t) => {
  const a = app(t, {
    apple: {
      pods: ['Alamofire'],
      binaryTargets: [
        { name: 'Out', path: '../../../Out.xcframework', license: 'MIT' },
        { name: 'Gone', path: 'Gone.xcframework', license: 'MIT' },
      ],
    },
    android: { jniLibs: { name: 'x', path: 'nowhere', license: 'MIT' } },
    ios: {},
  });
  const messages = findings(() => readNativeDeps(a.root, a.spec)).map((f) => f.message);
  const has = (re) =>
    assert.ok(
      messages.some((m) => re.test(m)),
      `${re} in\n${messages.join('\n')}`,
    );
  has(
    /unknown key apple\.pods \(apple\.packages, apple\.binaryTargets, apple\.frameworks\)\. CocoaPods is not supported: use a Swift package or a binary target/,
  );
  has(/unknown key ios \(apple, android, windows\)/);
  has(/\.\.\/\.\.\/\.\.\/Out\.xcframework is outside the app/);
  has(/Gone\.xcframework does not exist/);
  has(/android\.jniLibs: "path" nowhere does not exist/);
  assert.match(
    findings(() => readNativeDeps(app(t, '{ nope').root, join(app(t, '{ nope').dir, 'Core.native.ts')))[0].message,
    /not valid JSON/,
  );
});

test("native deps: only the built family's paths must exist (another may be built elsewhere)", (t) => {
  const a = app(t, {
    apple: { binaryTargets: [{ name: 'CoreClient', path: 'build/CoreClient.xcframework', license: 'MIT' }] },
    android: { maven: [{ coordinate: 'com.example:sdk:1.2.3', license: 'MIT' }] },
  });
  assert.equal(readNativeDeps(a.root, a.spec, { family: 'android' }).android.maven.length, 1);
  assert.match(
    findings(() => readNativeDeps(a.root, a.spec, { family: 'apple' }))[0].message,
    /build\/CoreClient\.xcframework does not exist/,
  );
  assert.match(
    findings(() => readNativeDeps(a.root, a.spec))[0].message,
    /does not exist/,
    'without a family, every path',
  );
});

test("native deps: the declared folders and binaries are not the module's implementation files", (t) => {
  const a = app(t, FULL, {
    files: { ...FULL_FILES, 'Core.kt': 'class CoreModule\n', 'core.rs': 'pub struct CoreModule;\n' },
  });
  const [m] = appModules(a.root);
  assert.deepEqual(m.files.map((f) => f.path).sort(), [
    'Core.kt',
    'Core.native.json',
    'Core.native.ts',
    'LICENSE.txt',
    'core.rs',
  ]);
});

test('native deps: a registry item holds text only, so local binaries and path crates are refused', (t) => {
  const a = app(t, FULL, { files: FULL_FILES });
  const messages = findings(() => readNativeDeps(a.root, a.spec, { registry: true })).map((f) => f.message);
  assert.equal(
    messages.filter((m) =>
      /a registry item holds text only\. Instead: publish the binary and declare it by URL/.test(m),
    ).length,
    3,
    messages.join('\n'),
  );
});

test("native deps: registry build checks an item's manifest the same way", (t) => {
  const meta = { version: '1.0.0', description: 'Core' };
  const ok = app(t, { android: { maven: [{ coordinate: 'com.example:sdk:1.2.3', license: 'MIT' }] } });
  assert.ok(
    moduleItem(ok.dir, 'core', meta).files.some((f) => f.path === 'Core.native.json'),
    'the manifest travels with the item',
  );
  const local = app(t, FULL, { files: FULL_FILES });
  assert.throws(
    () => moduleItem(local.dir, 'core', meta),
    /registry\/modules\/core\/Core\.native\.json:\d+: apple\.binaryTargets\[0\]: a registry item holds text only/,
  );
});

test('native deps: two modules that declare one library differently fail; the same declaration links once', (t) => {
  const a = app(t, {
    android: { maven: [{ coordinate: 'com.example:sdk:1.2.3', license: 'MIT' }] },
    apple: { packages: [{ url: 'https://github.com/a/b.git', exact: '1.0.0', products: ['B'], license: 'MIT' }] },
  });
  const b = app(
    t,
    {
      android: { maven: [{ coordinate: 'com.example:sdk:1.3.0', license: 'MIT' }] },
      apple: { packages: [{ url: 'https://github.com/a/b.git', exact: '1.0.0', products: ['B2'], license: 'MIT' }] },
    },
    { name: 'other', module: 'Other' },
  );
  const da = readNativeDeps(a.root, a.spec);
  const db = readNativeDeps(b.root, b.spec);
  const [f] = findings(() => mergeNativeDeps([da, db], 'android'));
  assert.match(
    f.message,
    /the Maven artifact com\.example:sdk is declared differently in native\/core\/Core\.native\.json\. Instead: declare it the same in both/,
  );
  const apple = mergeNativeDeps([da, db], 'apple');
  assert.equal(apple.packages.length, 1);
  assert.deepEqual(apple.packages[0].products, ['B', 'B2'], 'a package gives the products every module imports');
  assert.equal(mergeNativeDeps([da, da], 'android').maven.length, 1);
});

/** An app module entry for registrationFiles with its sources on every host and `deps`. */
const unit = (deps, { name = 'core', module = 'Core' } = {}) => ({
  name,
  module,
  locked: false,
  deps,
  files: [
    { path: `${module}.swift`, text: `final class ${module}Module {}\n` },
    { path: `${module}Module.kt`, text: `package app.${name}\nclass ${module}Module : ${module}Spec()\n` },
    { path: `${name}.rs`, text: `pub struct ${module}Module;\n` },
  ],
});
const byPath = (files) => Object.fromEntries(files.map((f) => [f.path, f.text]));

test('native deps: wired into the generated units of the modules the bundles use', (t) => {
  const a = app(t, FULL, { files: FULL_FILES });
  const deps = readNativeDeps(a.root, a.spec);
  const out = join(a.root, '.bake/native/ios');
  const ios = byPath(registrationFiles('ios', { bakenative: '../..', app: [unit(deps)], out }))['Package.swift'];
  assert.match(
    ios,
    /dependencies: \[\.package\(name: "BakeNative", path: "\.\.\/\.\."\),\n {4}\.package\(url: "https:\/\/github\.com\/RevenueCat\/purchases-ios\.git", exact: "5\.3\.0"\),\n {4}\.package\(url: "https:\/\/github\.com\/apple\/swift-collections", from: "1\.1\.0"\)\]/,
  );
  assert.match(
    ios,
    /\.product\(name: "RevenueCat", package: "purchases-ios"\),\n {6}\.product\(name: "DequeModule", package: "swift-collections"\),\n {6}\.product\(name: "OrderedCollections", package: "swift-collections"\),\n {6}"CoreClient",\n {6}"Remote",\n {4}\], linkerSettings: \[\.linkedFramework\("AVFoundation"\)\]\),/,
  );
  assert.match(
    ios,
    /\.binaryTarget\(name: "CoreClient", path: "\.\.\/\.\.\/\.\.\/native\/core\/frameworks\/CoreClient\.xcframework"\),/,
  );
  assert.match(
    ios,
    /\.binaryTarget\(name: "Remote", url: "https:\/\/example\.com\/Remote\.xcframework\.zip", checksum: "a{64}"\),/,
  );
  assert.doesNotMatch(ios, /\/private\/|\/var\/|\/tmp\//, 'no absolute paths');

  const gradle = byPath(registrationFiles('android', { app: [unit(deps)], out: join(a.root, '.bake/native/android') }))[
    'build.gradle.kts'
  ];
  assert.match(gradle, /    implementation\("com\.google\.android\.play:review:2\.0\.2"\)\n\}/);
  assert.match(
    gradle,
    /    sourceSets \{\n {8}getByName\("main"\)\.kotlin\.srcDir\("\.\.\/\.\.\/\.\.\/native\/core\/generated"\)\n {8}getByName\("main"\)\.jniLibs\.srcDir\("\.\.\/\.\.\/\.\.\/native\/core\/jniLibs"\)\n {4}\}/,
  );
  assert.doesNotMatch(gradle, /directories|Provider|layout\.buildDirectory/, "AGP's source set API takes paths");

  const cargo = byPath(
    registrationFiles('windows', {
      bakenative: '../../..',
      app: [unit(deps)],
      out: join(a.root, '.bake/native/windows'),
    }),
  )['Cargo.toml'];
  assert.match(
    cargo,
    /\nuniffi = \{ version = "=0\.28\.3", features = \["tokio"\] \}\ncore-client = \{ path = "\.\.\/\.\.\/\.\.\/native\/core\/rust" \}\n/,
  );
  assert.match(
    cargo,
    /\n\[patch\.crates-io\]\ntaffy = \{ path = "\.\.\/\.\.\/\.\.\/native\/rust\/vendor\/taffy" \}\n$/,
  );

  // A module without an implementation on the target (the host project implements it) brings
  // nothing; neither does an app without the module.
  const hostOnly = { ...unit(deps), files: [{ path: 'Core.kt', text: 'class CoreModule\n' }] };
  assert.doesNotMatch(
    byPath(registrationFiles('ios', { bakenative: '../..', app: [hostOnly], out }))['Package.swift'],
    /purchases-ios|CoreClient|AVFoundation/,
  );
  assert.doesNotMatch(
    byPath(registrationFiles('ios', { bakenative: '../..', out }))['Package.swift'],
    /purchases-ios|CoreClient|AVFoundation/,
  );
});

test("native deps: an app view's dependencies go on its own target", () => {
  const deps = {
    apple: {
      packages: [
        {
          url: 'https://github.com/a/charts.git',
          exact: '5.0.0',
          products: ['Charts'],
          identity: 'charts',
          license: 'Apache-2.0',
        },
      ],
      binaryTargets: [],
      frameworks: ['MapKit'],
    },
    android: { maven: [], jniLibs: null, sources: [] },
    windows: { crates: [] },
    file: 'native/views/Swatch.native.json',
  };
  const file = fileURLToPath(new URL('../../../examples/native-view/native/views/Swatch.native.ts', import.meta.url));
  const spec = readViewSpec(readFileSync(file, 'utf8'), 'native/views/Swatch.native.ts');
  const view = {
    name: 'Swatch',
    unit: {
      app: true,
      product: 'BakeNativeAppViewSwatch',
      specModule: 'BakeNativeAppViewSwatchSpec',
      class: 'SwatchView',
      spec,
      files: [],
      deps,
    },
  };
  const pkg = byPath(registrationFiles('ios', { bakenative: '../..', views: [view] }))['Package.swift'];
  assert.match(pkg, /\.package\(url: "https:\/\/github\.com\/a\/charts\.git", exact: "5\.0\.0"\)/);
  assert.match(
    pkg,
    /\.target\(name: "BakeNativeAppViewSwatch", dependencies: \[\.product\(name: "BakeNativeNativeViews", package: "BakeNative"\), "BakeNativeAppViewSwatchSpec", \.product\(name: "Charts", package: "charts"\)\], path: "Sources\/AppViews\/Swatch\/View", linkerSettings: \[\.linkedFramework\("MapKit"\)\]\),/,
  );
  assert.doesNotMatch(
    pkg.slice(pkg.indexOf('.target(name: "BakeNativeAppModules"'), pkg.indexOf('.target(name: "SwatchViewJSI"')),
    /Charts|MapKit/,
    'not on the modules target',
  );
});

test("native deps: a SwiftPM `from` needs the generated package's Package.resolved to pin it", (t) => {
  const a = app(t, FULL, { files: FULL_FILES });
  const merged = targetNativeDeps('ios', [unit(readNativeDeps(a.root, a.spec))]).all.apple;
  const dir = join(a.root, '.bake/native/ios');
  mkdirSync(dir, { recursive: true });
  const [missing, ...rest] = unpinnedPackages(dir, merged, '.bake/native/ios');
  assert.equal(rest.length, 0, 'exact needs no pin');
  assert.match(
    missing.message,
    /the Swift package swift-collections is declared from 1\.1\.0, and \.bake\/native\/ios\/Package\.resolved does not pin it: run `swift package resolve --package-path \.bake\/native\/ios` and keep its Package\.resolved \(bake build in a BakeNative checkout and bake native link write the package\), or declare "exact" instead \(native-deps\)/,
  );
  const resolved = (version) =>
    writeFileSync(
      join(dir, 'Package.resolved'),
      JSON.stringify({
        pins: [
          {
            identity: 'swift-collections',
            kind: 'remoteSourceControl',
            location: 'https://github.com/apple/swift-collections',
            state: { revision: 'abc', version },
          },
        ],
        version: 2,
      }),
    );
  resolved('1.2.3');
  assert.deepEqual(unpinnedPackages(dir, merged), []);
  resolved('2.0.0');
  assert.match(
    unpinnedPackages(dir, merged, 'x')[0].message,
    /pins 2\.0\.0, outside 1\.1\.0 up to the next major version/,
  );
  resolved('1.0.9');
  assert.equal(unpinnedPackages(dir, merged).length, 1);
});

test('native deps: libraries reach the notices; bake package needs a shared thirdParty entry for each', (t) => {
  const a = app(t, FULL, { files: FULL_FILES });
  const { libraries } = targetNativeDeps('ios', [unit(readNativeDeps(a.root, a.spec))]);
  assert.deepEqual(
    libraries.map((l) => [l.name, l.version, l.license]),
    [
      ['purchases-ios', '5.3.0', 'MIT'],
      ['swift-collections', '1.1.0', 'Apache-2.0'],
      ['CoreClient', '2.0.0', 'LicenseRef-Proprietary'],
      ['Remote', null, 'BSD-3-Clause'],
    ],
  );
  const components = nativeDepComponents(libraries, 'the ios host');
  assert.deepEqual(components[2].texts, [{ title: 'license', text: 'Copyright the app.\n' }]);
  assert.deepEqual(components[0].where, ['the ios host']);

  const thirdParty = [
    { name: 'purchases-ios', version: '^5.0.0', mode: 'shared' },
    { name: 'swift-collections', version: '>=2.0.0', mode: 'shared' },
    { name: 'CoreClient', version: '>=2.0.0', mode: 'isolated' },
  ];
  const issues = packageDepIssues(libraries, thirdParty, rangeAccepts).map((f) => f.message);
  assert.equal(issues.length, 3, issues.join('\n'));
  assert.match(issues[0], /the Swift package swift-collections is 1\.1\.0, outside its thirdParty range ">=2\.0\.0"/);
  assert.match(
    issues[1],
    /the binary target CoreClient is thirdParty "isolated" in package\.json: native dependencies of modules are linked "shared"/,
  );
  assert.match(
    issues[2],
    /the binary target Remote is not in package\.json "bakenative"\.package\.thirdParty: a package links it from the host\. Add \{ "name": "Remote", "version": ">=0\.0\.0", "mode": "shared" \}/,
  );
  // A Maven artifact matches the entry whose android.maven is its group:artifact (or named by its artifact).
  const maven = [{ name: 'com.google.android.play:review', version: '2.0.2', kind: 'Maven artifact' }];
  assert.deepEqual(
    packageDepIssues(
      maven,
      [
        {
          name: 'play-review',
          version: '~2.0.0',
          mode: 'shared',
          android: { maven: 'com.google.android.play:review', packages: ['com.google.android.play.core.review'] },
        },
      ],
      rangeAccepts,
    ),
    [],
  );
  assert.deepEqual(packageDepIssues(maven, [{ name: 'review', version: '2.x', mode: 'shared' }], rangeAccepts), []);
  assert.match(
    packageDepIssues(maven, [], rangeAccepts)[0].message,
    /Add \{ "name": "review", .*"android": \{ "maven": "com\.google\.android\.play:review"/,
  );
});

// ---------------------------------------------------------------- through the built CLI

const bake = fileURLToPath(new URL('../dist/bake.js', import.meta.url));
const repo = fileURLToPath(new URL('../../../', import.meta.url));

/** An app whose bundle calls native.Core (`calls`) and whose Core module declares `deps`. */
function cliApp(t, deps, { calls = true } = {}) {
  const a = app(t, deps, {
    files: {
      'Core.swift':
        'import BakeNativeKit\n\npublic final class CoreModule: CoreSpec {\n  public init() {}\n  public func ping() {}\n}\n',
      'Core.kt': 'package app.core\n\nclass CoreModule : CoreSpec() {\n    override fun ping() {}\n}\n',
      'core.rs':
        'use crate::core_spec::CoreSpec;\n\n#[derive(Default)]\npub struct CoreModule;\n\nimpl CoreSpec for CoreModule {\n    fn ping(&self) {}\n}\n',
      'frameworks/CoreClient.xcframework': null,
      // The dependencies' own files: Kotlin bindings, a Rust crate and a binary library. They are
      // linked as dependencies, not copied as the module's sources.
      'generated/uniffi/core/Bindings.kt': 'package uniffi.core\n\nfun hello() = 1\n',
      'rust/Cargo.toml': '[package]\nname = "core-client"\nversion = "2.0.0"\nedition = "2021"\n',
      'rust/src/lib.rs': 'pub fn hello() -> u32 { 1 }\n',
    },
  });
  mkdirSync(join(a.dir, 'jniLibs/arm64-v8a'), { recursive: true });
  writeFileSync(
    join(a.dir, 'jniLibs/arm64-v8a/libcore_client.so'),
    Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0xff, 0xfe, 0x00, 0x80]),
  );
  writeFileSync(
    a.spec,
    "import type { NativeModule } from '@bake-native/core';\nexport interface Core extends NativeModule {\n  ping(): void;\n}\n",
  );
  mkdirSync(join(a.root, 'src'));
  writeFileSync(
    join(a.root, 'src/App.tsrx'),
    `import { useEffect } from 'octane';\nimport { NativeModuleRegistry } from '@bake-native/octane';\n\nexport function App() @{\n  useEffect(() => { ${calls ? "NativeModuleRegistry.getEnforcing('Core').ping();" : ''} }, []);\n  <text>{'hi'}</text>\n}\n`,
  );
  symlinkSync(join(repo, 'node_modules'), join(a.root, 'node_modules'), 'junction');
  return a;
}
const run = (root, args) =>
  spawnSync(process.execPath, [bake, ...args, '--root', root], { cwd: repo, encoding: 'utf8' });

const CLI = {
  apple: {
    packages: [
      {
        url: 'https://github.com/RevenueCat/purchases-ios.git',
        exact: '5.3.0',
        products: ['RevenueCat'],
        license: 'MIT',
      },
    ],
    binaryTargets: [
      {
        name: 'CoreClient',
        path: 'frameworks/CoreClient.xcframework',
        version: '2.0.0',
        license: 'LicenseRef-Proprietary',
      },
    ],
    frameworks: ['AVFoundation'],
  },
  android: {
    maven: [{ coordinate: 'com.google.android.play:review:2.0.2', license: 'Apache-2.0' }],
    jniLibs: { name: 'core-client-jni', path: 'jniLibs', version: '2.0.0', license: 'LicenseRef-Proprietary' },
    sources: ['generated'],
  },
  windows: {
    crates: {
      uniffi: { version: '0.28.3', license: 'MPL-2.0' },
      'core-client': { path: 'rust', license: 'LicenseRef-Proprietary' },
    },
  },
};

// One build of three targets, so that a dependency of one target cannot reach another unseen.
// A CI runner needs 46 to 62 s for it.
test("bake build: a module's native dependencies reach the registration and the notices of the targets that use it", (t) => {
  const a = cliApp(t, CLI);
  const r = run(a.root, ['build', '--target', 'ios,android,windows']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const read = (p) => readFileSync(join(a.root, p), 'utf8');
  assert.match(
    read('.bake/native/ios/Package.swift'),
    /\.package\(url: "https:\/\/github\.com\/RevenueCat\/purchases-ios\.git", exact: "5\.3\.0"\)/,
  );
  assert.match(
    read('.bake/native/ios/Package.swift'),
    /\.binaryTarget\(name: "CoreClient", path: "\.\.\/\.\.\/\.\.\/native\/core\/frameworks\/CoreClient\.xcframework"\)/,
  );
  assert.match(
    read('.bake/native/android/build.gradle.kts'),
    /implementation\("com\.google\.android\.play:review:2\.0\.2"\)/,
  );
  assert.match(
    read('.bake/native/android/build.gradle.kts'),
    /getByName\("main"\)\.jniLibs\.srcDir\("\.\.\/\.\.\/\.\.\/native\/core\/jniLibs"\)/,
  );
  assert.match(
    read('.bake/native/android/build.gradle.kts'),
    /getByName\("main"\)\.kotlin\.srcDir\("\.\.\/\.\.\/\.\.\/native\/core\/generated"\)/,
  );
  assert.match(
    read('.bake/native/windows/Cargo.toml'),
    /core-client = \{ path = "\.\.\/\.\.\/\.\.\/native\/core\/rust" \}/,
  );
  // Only the module's own implementation is copied; the bindings, crate and binaries are linked.
  assert.deepEqual(readdirSync(join(a.root, '.bake/native/android/src/main/kotlin/app/core')), ['Core.kt']);
  assert.deepEqual(readdirSync(join(a.root, '.bake/native/windows/app/core')), ['core.rs']);
  assert.deepEqual(readdirSync(join(a.root, '.bake/native/ios/Sources/BakeNativeAppModules/App/core')), ['Core.swift']);
  // SwiftPM reads the generated manifest (a Mac with Swift).
  if (process.platform === 'darwin' && spawnSync('swift', ['--version']).status === 0) {
    const dump = spawnSync('swift', ['package', 'dump-package', '--package-path', join(a.root, '.bake/native/ios')], {
      encoding: 'utf8',
    });
    assert.equal(dump.status, 0, dump.stderr);
    const targets = JSON.parse(dump.stdout).targets.map((x) => [x.name, x.type]);
    assert.deepEqual(
      targets.find(([n]) => n === 'CoreClient'),
      ['CoreClient', 'binary'],
    );
  }
  assert.match(
    read('dist/ios/THIRD_PARTY_NOTICES.txt'),
    /- purchases-ios 5\.3\.0 \[MIT\]: the ios host \(app native modules\)/,
  );
  assert.match(read('dist/ios/THIRD_PARTY_NOTICES.txt'), /- CoreClient 2\.0\.0 \[LicenseRef-Proprietary\]/);
  assert.match(
    read('dist/android/THIRD_PARTY_NOTICES.txt'),
    /- com\.google\.android\.play:review 2\.0\.2 \[Apache-2\.0\]/,
  );
  assert.match(read('dist/windows/THIRD_PARTY_NOTICES.txt'), /- uniffi 0\.28\.3 \[MPL-2\.0\]/);
  assert.doesNotMatch(
    read('dist/android/THIRD_PARTY_NOTICES.txt'),
    /purchases-ios|uniffi/,
    "each target lists its own host's",
  );
}, 180_000);

// An over-the-air update can bring the first call, but not the native part.
test('bake build: a bundle that does not call the module links and names its native dependencies too', (t) => {
  const a = cliApp(t, CLI, { calls: false });
  const r = run(a.root, ['build', '--target', 'ios,android']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const [file, dependencies] of [
    ['.bake/native/ios/Package.swift', ['purchases-ios', 'CoreClient']],
    ['.bake/native/android/build.gradle.kts', ['play:review', 'native/core/jniLibs']],
    ['dist/ios/THIRD_PARTY_NOTICES.txt', ['purchases-ios', 'CoreClient']],
    ['dist/android/THIRD_PARTY_NOTICES.txt', ['play:review', 'core-client-jni']],
  ] as const) {
    const text = readFileSync(join(a.root, file), 'utf8');
    for (const name of dependencies) assert.ok(text.includes(name), `${file}: ${name}`);
  }
});

// Several builds: 43 to 56 s on a CI runner.
test('bake build and bake check fail closed on a native dependency problem, at its line', (t) => {
  const a = cliApp(t, {
    ...CLI,
    android: { maven: [{ coordinate: 'com.google.android.play:review:2.+', license: 'Apache-2.0' }] },
  });
  for (const args of [
    ['build', '--target', 'android'],
    ['check', '--target', 'android'],
  ]) {
    const r = run(a.root, args);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /native\/core\/Core\.native\.json:\d+/);
    assert.match(
      r.stderr,
      /com\.google\.android\.play:review:2\.\+ is not an exact version\. Instead: pin one version .*\(native-deps\)/,
    );
  }
  // A SwiftPM `from` without the generated package's Package.resolved pin.
  const b = cliApp(t, {
    apple: {
      packages: [
        {
          url: 'https://github.com/apple/swift-collections',
          from: '1.1.0',
          products: ['DequeModule'],
          license: 'Apache-2.0',
        },
      ],
    },
  });
  const r = run(b.root, ['check', '--target', 'ios']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(
    r.stderr,
    /swift-collections is declared from 1\.1\.0, and \.bake\/native\/ios\/Package\.resolved does not pin it/,
  );
}, 180_000);

test("bake build: a SwiftPM `from` builds once the generated package's Package.resolved pins it", (t) => {
  const a = cliApp(t, {
    apple: {
      packages: [
        {
          url: 'https://github.com/apple/swift-collections',
          from: '1.1.0',
          products: ['DequeModule'],
          license: 'Apache-2.0',
        },
      ],
    },
  });
  const first = run(a.root, ['build', '--target', 'ios']);
  assert.equal(first.status, 1, first.stdout + first.stderr);
  assert.match(
    first.stderr,
    /swift-collections is declared from 1\.1\.0, and \.bake\/native\/ios\/Package\.resolved does not pin it/,
  );
  // The failed build still wrote the package for `swift package resolve`, which writes this file.
  const pkg = join(a.root, '.bake/native/ios');
  assert.match(
    readFileSync(join(pkg, 'Package.swift'), 'utf8'),
    /\.package\(url: "https:\/\/github\.com\/apple\/swift-collections", from: "1\.1\.0"\)/,
  );
  writeFileSync(
    join(pkg, 'Package.resolved'),
    JSON.stringify({
      pins: [
        {
          identity: 'swift-collections',
          kind: 'remoteSourceControl',
          location: 'https://github.com/apple/swift-collections',
          state: { revision: '0'.repeat(40), version: '1.7.7' },
        },
      ],
      version: 3,
    }),
  );
  const second = run(a.root, ['build', '--target', 'ios']);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(
    JSON.parse(readFileSync(join(pkg, 'Package.resolved'), 'utf8')).pins[0].state.version,
    '1.7.7',
    'the build keeps it',
  );
});

test('bake check: a packaged app needs a shared thirdParty entry for each native dependency', (t) => {
  const a = cliApp(t, {
    apple: {
      packages: [
        {
          url: 'https://github.com/RevenueCat/purchases-ios.git',
          exact: '5.3.0',
          products: ['RevenueCat'],
          license: 'MIT',
        },
      ],
    },
  });
  const json = (thirdParty) =>
    writeFileSync(
      join(a.root, 'package.json'),
      JSON.stringify({ name: 'core-app', version: '1.0.0', bakenative: { package: { name: 'CoreApp', thirdParty } } }),
    );
  json([]);
  const missing = run(a.root, ['check', '--target', 'ios']);
  assert.equal(missing.status, 1, missing.stdout + missing.stderr);
  assert.match(missing.stderr, /native\/core\/Core\.native\.json:\d+/);
  assert.match(
    missing.stderr,
    /the Swift package purchases-ios is not in package\.json "bakenative"\.package\.thirdParty/,
  );
  json([
    { name: 'purchases-ios', version: '^5.0.0', mode: 'shared', ios: { language: 'swift', modules: ['RevenueCat'] } },
  ]);
  const ok = run(a.root, ['check', '--target', 'ios']);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
});

test('bake build: the fixture the PC compiles (tests/native-deps/app) links JNA as an AAR, its bindings and a crate', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bake-native-deps-fixture-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(repo, 'tests/native-deps/app'), root, { recursive: true });
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const r = run(root, ['build', '--target', 'ios,android,windows']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const read = (p) => readFileSync(join(root, p), 'utf8');
  const gradle = read('.bake/native/android/build.gradle.kts');
  assert.match(
    gradle,
    /implementation\("net\.java\.dev\.jna:jna:5\.17\.0@aar"\)\n    implementation\("androidx\.annotation:annotation:1\.9\.1"\)/,
  );
  assert.match(gradle, /getByName\("main"\)\.kotlin\.srcDir\("\.\.\/\.\.\/\.\.\/native\/core\/generated"\)/);
  assert.match(read('.bake/native/windows/Cargo.toml'), /itoa = \{ version = "=1\.0\.11" \}/);
  assert.match(
    read('.bake/native/ios/Package.swift'),
    /\.package\(url: "https:\/\/github\.com\/apple\/swift-collections\.git", exact: "1\.1\.4"\)/,
  );
  assert.match(
    read('dist/android/THIRD_PARTY_NOTICES.txt'),
    /- net\.java\.dev\.jna:jna 5\.17\.0 \[Apache-2\.0 OR LGPL-2\.1-or-later\]/,
  );
});

test("the generated crate carries the BakeNative workspace's patches (native/rust/Cargo.toml)", () => {
  const text = readFileSync(join(repo, 'native/rust/Cargo.toml'), 'utf8');
  const section = text.slice(text.indexOf('[patch.crates-io]')).split(/\n\[/)[0];
  const patches = [...section.matchAll(/^([\w-]+)\s*=\s*\{\s*path\s*=\s*"([^"]+)"\s*\}/gm)].map((m) => [m[1], m[2]]);
  assert.ok(patches.length > 0);
  assert.deepEqual(
    CARGO_PATCHES,
    patches,
    'keep CARGO_PATCHES (@bake-native/codegen) equal to native/rust/Cargo.toml [patch.crates-io]',
  );
  const cargo = byPath(registrationFiles('windows', { bakenative: '../../..' }))['Cargo.toml'];
  for (const [name, path] of patches)
    assert.match(cargo, new RegExp(`\\n${name} = \\{ path = "\\.\\./\\.\\./\\.\\./native/rust/${path}" \\}`));
});

// The Android and Windows legs (a machine with the Android SDK, cargo for Windows): the generated
// units of tests/native-deps/app configure and compile for real. Set BAKE_NATIVE_DEPS_HOSTS to
// android, windows or both (comma-separated); the Mac lane skips them.
const hosts = (process.env.BAKE_NATIVE_DEPS_HOSTS ?? '')
  .split(',')
  .map((h) => h.trim())
  .filter(Boolean);
test(
  "the fixture's generated Gradle module and crate configure and compile on their hosts",
  { skip: !hosts.length && 'set BAKE_NATIVE_DEPS_HOSTS=android,windows on a machine with those toolchains' },
  (t) => {
    const root = mkdtempSync(join(tmpdir(), 'bake-native-deps-hosts-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    cpSync(join(repo, 'tests/native-deps/app'), root, { recursive: true });
    symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
    const r = run(root, ['build', '--target', hosts.join(',')]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const shell = { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 << 20 };
    if (hosts.includes('android')) {
      const host = join(repo, 'examples/android');
      // Configuration and Kotlin compilation of the generated module (JNA as an AAR, the bindings).
      // examples/android has the POSIX wrapper only: Windows runs it in Git for Windows' bash, as
      // examples/android/android.ts does.
      const g = spawnSync(
        process.platform === 'win32' ? gitBash() : 'sh',
        [
          join(host, 'gradlew'),
          '--no-watch-fs',
          '-q',
          `-Pbakenative.appModules=${join(root, '.bake/native/android')}`,
          ':bakenative-app-modules:compileDebugKotlin',
        ],
        { encoding: 'utf8', maxBuffer: 64 << 20, cwd: host },
      );
      assert.equal(g.status, 0, `${g.stdout}\n${g.stderr}`.slice(-6000));
    }
    if (hosts.includes('windows')) {
      const c = spawnSync('cargo', ['check', '--manifest-path', join(root, '.bake/native/windows/Cargo.toml')], shell);
      assert.equal(c.status, 0, c.stderr.slice(-6000));
    }
  },
);

/** Git for Windows' bash: $BAKE_BASH, else beside the git on PATH (examples/android/android.ts). */
function gitBash() {
  if (process.env.BAKE_BASH) return process.env.BAKE_BASH;
  const git = spawnSync('where', ['git'], { encoding: 'utf8' }).stdout?.split(/\r?\n/).find(Boolean);
  const candidates = [
    ...(git ? [join(dirname(git), '../bin/bash.exe'), join(dirname(git), '../../bin/bash.exe')] : []),
    join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/bin/bash.exe'),
  ];
  const found = candidates.find((c) => existsSync(c));
  assert.ok(found, "Git for Windows' bash not found: install Git for Windows or set BAKE_BASH to its bin\\bash.exe");
  return found;
}
