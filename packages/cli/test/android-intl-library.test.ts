// `bake package android` puts the Intl library of a feature into its AAR, under a name of its own that its
// bundle tells the runtime. The compiler is a stand-in here: what it is asked for is the subject.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { intlBootstrap, releaseCheck, type IntlLink, type IntlPlan } from '@bake-native/compiler';
import { onTestFinished, test } from 'vitest';
import {
  androidIntlClangArgs,
  androidNdk,
  intlTools,
  buildAndroidIntlLibraries,
  featureIntl,
  intlNotices,
  ndkCompiler,
  unnamedIntl,
} from '../src/android-intl-library.ts';
import { packageManifest, resolveAppPackageConfig } from '../src/package.ts';

const NDK = '28.2.13676358';
const plan: IntlPlan = { version: '2.3.3-bake.1', locales: ['ko', 'en'], apis: ['PluralRules'] };
const uses = [{ api: 'PluralRules', file: 'src/App.tsx', line: 12, column: 5 }];

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'bake-android-intl-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

function put(file: string, text = '') {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function ndk(dir: string, revision = NDK) {
  put(join(dir, 'source.properties'), `Pkg.Desc = Android NDK\nPkg.Revision = ${revision}\n`);
  put(join(dir, 'toolchains/llvm/prebuilt/host/bin/clang++'));
  return dir;
}

const feature = (name: string) =>
  resolveAppPackageConfig(tempDir(), new Set(), { appId: `com.acme.${name.toLowerCase()}`, name });

/** A FormatJS SDK with a library for `triples`, and a compiler that writes what it was asked for. */
function tools(triples = ['aarch64-linux-android', 'armv7-linux-androideabi']) {
  const sdk = tempDir();
  for (const triple of triples) put(join(sdk, 'lib', triple, 'libformatjs_intl_hermes.a'));
  const calls: string[][] = [];
  const packs = [{ kind: 'PluralRules', locale: 'en', tags: ['ko', 'en'], json: '{}' }];
  return {
    calls,
    link: async (_root: string, _target: string, wanted: IntlPlan): Promise<IntlLink> => ({ ...wanted, sdk, packs }),
    exec: async (compiler: string, args: string[]) => {
      calls.push([compiler, ...args]);
      writeFileSync(args.at(-1)!, args[0]);
      return '';
    },
  };
}

test('two features in one app have two libraries, and each bundle names its own', () => {
  const names = ['CheckoutFlow', 'DeliveryCard'].map((name) => {
    const intl = featureIntl(plan, 'android', { android: feature(name) })!;
    assert.ok(intlBootstrap(intl).endsWith(`["ko","en"],["PluralRules"],"${intl.library}");\n`));
    return intl.library;
  });
  assert.deepEqual(names, ['libcheckoutflow_intl.so', 'libdeliverycard_intl.so']);
});

test('a bundle that is not for a feature package stays as it was', () => {
  assert.equal(featureIntl(plan, 'android'), plan);
  assert.equal(featureIntl(plan, 'ios', { ios: feature('Pay') }), plan);
  assert.equal(featureIntl(undefined, 'android', { android: feature('Pay') }), undefined);
  assert.ok(intlBootstrap(plan).endsWith('["ko","en"],["PluralRules"]);\n'));
});

test('the library is compiled once for each phone ABI, with its own C++ runtime and two exports', async () => {
  const root = tempDir();
  const { calls, ...stand } = tools();
  const env = { ANDROID_NDK_ROOT: ndk(tempDir()) };
  const libraries = await buildAndroidIntlLibraries({ root, plan: { ...plan, library: 'libpay_intl.so' }, env }, stand);
  assert.deepEqual(
    Object.entries(libraries)
      .map(([path, bytes]) => [path, bytes.toString()])
      .sort(),
    [
      ['jni/arm64-v8a/libpay_intl.so', '--target=aarch64-linux-android28'],
      ['jni/armeabi-v7a/libpay_intl.so', '--target=armv7a-linux-androideabi28'],
    ],
  );
  for (const args of calls) {
    for (const flag of ['-static-libstdc++', '-fvisibility=hidden', '-Wl,-soname,libpay_intl.so', '-Wl,--no-undefined'])
      assert.ok(args.includes(flag), flag);
    assert.ok(args.some((arg) => basename(arg) === 'pluralrules.cpp'));
    assert.ok(args.some((arg) => arg.endsWith(join('vendor/jsi/jsi/jsi.cpp'))));
    const map = args
      .find((arg) => arg.startsWith('-Wl,--version-script,'))!
      .split(',')
      .at(-1)!;
    assert.equal(readFileSync(map, 'utf8'), '{ global: bake_app_install_intl; bake_app_intl_jsi; local: *; };\n');
  }
});

test('an ABI without a FormatJS library stops the build before anything is compiled', async () => {
  const { calls, ...stand } = tools(['aarch64-linux-android']);
  const env = { ANDROID_NDK_ROOT: ndk(tempDir()) };
  await assert.rejects(
    buildAndroidIntlLibraries({ root: tempDir(), plan: { ...plan, library: 'libpay_intl.so' }, env }, stand),
    /FormatJS 2\.3\.3-bake\.1 has no library for armeabi-v7a/,
  );
  assert.equal(calls.length, 0);
});

test('without the pinned NDK the build stops, with the place in the source and both ways out', () => {
  const sdk = tempDir();
  const env = { ANDROID_HOME: sdk, ANDROID_NDK_ROOT: ndk(tempDir(), '27.1.12297006') };
  assert.throws(
    () => androidNdk(plan.apis, uses, env),
    (error: Error) => {
      assert.match(error.message, /^Intl\.PluralRules \(src\/App\.tsx:12:5\) needs a C\+\+ library/);
      assert.match(error.message, /sdkmanager "ndk;28\.2\.13676358"/);
      assert.match(error.message, /Intl\.PluralRules: choose the plural form/);
      return true;
    },
  );
  // Another version in the environment does not hide the pinned one of the SDK.
  assert.equal(
    androidNdk(
      plan.apis,
      uses,
      env.ANDROID_HOME ? { ...env, ANDROID_HOME: dirname(dirname(ndk(join(sdk, 'ndk', NDK)))) } : env,
    ),
    join(sdk, 'ndk', NDK),
  );
});

test('the build asks for the FormatJS package first, and for the NDK only when the package is there', async () => {
  const feature = { ...plan, library: 'libpay_intl.so' };
  const env = { ANDROID_HOME: tempDir() };
  const missing = async () => Promise.reject(new Error('@bake-native/formatjs-android is not on npm'));
  await assert.rejects(
    intlTools({ root: tempDir(), target: 'android', plan: feature, uses, env }, missing),
    /not on npm/,
  );
  const { link } = tools(['aarch64-linux-android']);
  await assert.rejects(
    intlTools({ root: tempDir(), target: 'android', plan: feature, uses, env }, link),
    /needs a C\+\+ library/,
  );
  // An app's library is compiled with the app, not here.
  await intlTools({ root: tempDir(), target: 'android', plan, uses, env }, link);
});

test("the compiler is found beside other entries of the NDK's folder, and the build stops without one", () => {
  const dir = tempDir();
  const prebuilt = join(dir, 'toolchains/llvm/prebuilt');
  put(join(prebuilt, '.DS_Store'));
  mkdirSync(join(prebuilt, 'an-empty-host/bin'), { recursive: true });
  const mac = join(prebuilt, 'darwin-x86_64/bin/clang++');
  put(mac);
  assert.equal(ndkCompiler(dir), mac);
  rmSync(mac);
  assert.throws(() => ndkCompiler(dir), /has no compiler.*sdkmanager "ndk;28\.2\.13676358"/);
  assert.throws(() => ndkCompiler(tempDir()), /has no compiler/);
  const windows = join(prebuilt, 'windows-x86_64/bin/clang++.exe');
  put(windows);
  assert.equal(ndkCompiler(dir), windows);
});

test("the feature's notices name what its library links, and an app's stay with the host", () => {
  const formatjs = [
    { name: 'FormatJS Hermes Intl', version: '1', license: 'MIT', url: '', where: ['lib/'], texts: [] },
  ];
  assert.deepEqual(
    intlNotices(formatjs, 'android').map((c) => [c.name, ...c.where]),
    [['FormatJS Hermes Intl', 'the android host']],
  );
  const own = intlNotices(formatjs, 'android', 'libpay_intl.so');
  assert.deepEqual(
    own.map((c) => c.name),
    ['FormatJS Hermes Intl', 'JSI (of the Hermes JavaScript engine)', 'LLVM libc++ (C++ standard library)'],
  );
  for (const c of own) assert.deepEqual(c.where, ['jni/<abi>/libpay_intl.so']);
  for (const c of own.slice(1)) assert.ok(c.texts[0].text.length > 500, c.name);
});

test('an update must fit the Intl library of the package it runs in', () => {
  const pkg = feature('Pay');
  const intl = { ...plan, library: 'libpay_intl.so' };
  const bundle = { target: 'android', hermesBytecode: 1, hostProtocol: 1, batchDigest: '', requires: {}, intl };
  const provides = (bundleIntl?: IntlPlan) => packageManifest(pkg, { ...bundle, intl: bundleIntl });
  const reasons = (wanted: IntlPlan | undefined, have?: IntlPlan) =>
    releaseCheck({ ...bundle, intl: wanted }, provides(have)).reasons.filter((r) => r.includes('Intl'));
  assert.deepEqual(reasons(intl, intl), []);
  assert.deepEqual(reasons(undefined, intl), []);
  assert.deepEqual(reasons({ ...intl, locales: ['ko'] }, intl), []);
  assert.match(reasons(intl)[0], /^Intl\.PluralRules: the package has none of these APIs/);
  // `bake build` does not know the package's name.
  assert.match(reasons(plan, intl)[0], /does not name its library.*libpay_intl\.so.*bake package android/);
  assert.match(reasons({ ...intl, apis: ['PluralRules', 'ListFormat'] }, intl)[0], /Intl\.ListFormat/);
  assert.match(reasons({ ...intl, locales: ['ko', 'fr'] }, intl)[0], /no data for fr/);
  assert.match(reasons({ ...intl, version: '9' }, intl)[0], /needs FormatJS 9/);
});

test('the clang arguments take the ABI folder of FormatJS and end with the output', () => {
  const args = androidIntlClangArgs({
    clang: 'aarch64-linux-android',
    rust: 'aarch64-linux-android',
    sdk: '/sdk',
    install: '/w/intl.cpp',
    adapters: ['locale.cpp'],
    exportsMap: '/w/exports.map',
    out: '/w/a.so',
    file: 'liba_intl.so',
  });
  assert.ok(args.includes(join('/sdk', 'lib/aarch64-linux-android/libformatjs_intl_hermes.a')));
  assert.ok(args.includes(join('/sdk', 'src/locale.cpp')));
  assert.deepEqual(args.slice(-2), ['-o', '/w/a.so']);
});

test('`bake build` stops a declared feature package and warns any other project, because the bundle names no library', () => {
  const build = { target: 'android', command: 'build', packaged: false };
  assert.match(
    unnamedIntl(plan, build)!,
    /^Intl\.PluralRules: this bundle does not name an Intl library\. In your own app with the published runtime, and in an update of a feature package, the APIs are undefined\. Build a feature with `bake package android`/,
  );
  assert.throws(
    () => unnamedIntl(plan, { ...build, packaged: true }),
    /`bake build` cannot build this feature.*`bake package android`/,
  );
  // Nothing to say: no such API, a named library, another command or another platform.
  assert.equal(unnamedIntl(undefined, { ...build, packaged: true }), null);
  assert.equal(unnamedIntl({ ...plan, library: 'libcheckout_intl.so' }, { ...build, packaged: true }), null);
  assert.equal(unnamedIntl(plan, { ...build, command: 'run', packaged: true }), null);
  assert.equal(unnamedIntl(plan, { ...build, target: 'ios', packaged: true }), null);
});
