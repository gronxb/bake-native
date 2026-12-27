import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { aarPackageManifest, checkAar, readZip } from '../src/aar-check.ts';
import {
  androidFeatureEntryJava,
  androidFeatureManifestXml,
  androidFeaturePom,
  buildPackageAar,
} from '../src/build-android-package.ts';
import { writeAppPackages } from '../src/build-package.ts';
import { packageManifest, resolveAppPackageConfig } from '../src/package.ts';
import { appEntrySwift, packageEntrySwift } from '../src/package-entry.ts';

const bake = fileURLToPath(new URL('../dist/bake.js', import.meta.url));
const javac = process.env.JAVA_HOME
  ? join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac')
  : 'javac';
const hasJavac = spawnSync(javac, ['-version'], { stdio: 'ignore' }).status === 0;

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

test('resolveAppPackageConfig synthesizes defaults from package.json and bake.config appId', () => {
  const dir = tempDir('bake-pkg-defaults-');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'checkout-flow', version: '1.2.3' }));

  const cfg = resolveAppPackageConfig(dir, new Set(), { appId: 'com.acme.checkout-flow' });
  assert.equal(cfg.name, 'CheckoutFlow');
  assert.equal(cfg.id, 'com.acme.checkout-flow');
  assert.equal(cfg.version, '1.2.3');
  // Hyphenated iOS appId is sanitized for Android Java package names.
  assert.equal(cfg.android.package, 'com.acme.checkout_flow');
  assert.equal(cfg.android.resourcePrefix, 'checkoutflow_');
  assert.equal(cfg.android.soPrefix, 'libcheckoutflow');

  // Explicit --name override works alongside inferred config.
  const overridden = resolveAppPackageConfig(dir, new Set(), { appId: 'com.acme.checkout', name: 'PayWidget' });
  assert.equal(overridden.name, 'PayWidget');
  assert.equal(overridden.id, 'com.acme.checkout');
});

test('iOS packageEntrySwift and appEntrySwift target BakeNativeRootView with full-screen and inline fitsContent APIs', () => {
  const pkgSwift = packageEntrySwift('CheckoutFlow');
  const spmSwift = appEntrySwift('CheckoutFlow', 'ios');

  for (const [label, src] of [
    ['packageEntrySwift', pkgSwift],
    ['appEntrySwift', spmSwift],
  ]) {
    assert.match(src, /@_exported import BakeNativeKit/, label);
    assert.match(src, /BakeNativeRootView/, label);
    assert.match(src, /public static func mount\(\s*in container: UIView,/, label);
    assert.match(src, /configure\(rootView\)[^}]*rootView\.mount\(in: container\)/, label);
    assert.match(src, /public static func makeView\(/, label);
    assert.match(src, /fitsContent: Bool = false/, label);
    assert.match(src, /public static func makeViewController\(/, label);
    assert.match(src, /public struct CheckoutFlowView: View/, label);
    assert.match(src, /rootView\.fitsContent = fitsContent/, label);
    assert.match(src, /rootView\.onContentHeight/, label);
    assert.match(src, /public static func use\(update directory: URL\?\)/, label);
    // Must not reference removed pre-Signal-Engine types.
    assert.doesNotMatch(
      src,
      /\bBakeNativePackage\b(?!\.json)/,
      `${label} must not reference removed BakeNativePackage`,
    );
    for (const removed of ['BakeNativeBundle', 'BakeNativeSurface', 'BakeNativeViewController']) {
      assert.doesNotMatch(src, new RegExp(`\\b${removed}\\b`), `${label} must not reference removed ${removed}`);
    }
  }
  assert.match(pkgSwift, /packageManifestURL/);
  assert.doesNotMatch(spmSwift, /packageManifestURL/);
});

test('the iOS entry registers the compiled-in modules before each `configure` of the host', () => {
  const register = 'registerPackagedModules(rootView)';
  const src = packageEntrySwift('CheckoutFlow', ['GreeterModule', 'RadioModule']);
  const calls = src
    .split('\n')
    .flatMap((line, i, lines) => (/^\s*configure\??\(rootView\)$/.test(line) ? [lines[i - 1]!.trim()] : []));
  // mount, makeView, makeViewController and the SwiftUI view.
  assert.deepEqual(calls, [register, register, register, register]);
  assert.match(
    src,
    /private func registerPackagedModules\(_ rootView: BakeNativeRootView\) \{\n  rootView\.registerModule\(GreeterModule\(\)\)\n  rootView\.registerModule\(RadioModule\(\)\)\n\}/,
  );
  for (const none of [packageEntrySwift('CheckoutFlow'), appEntrySwift('CheckoutFlow', 'ios')])
    assert.doesNotMatch(none, /registerPackagedModules/);
});

test('androidFeatureEntryJava and androidFeatureManifestXml expose full-screen, inline fitsContent, and OTA APIs', () => {
  const java = androidFeatureEntryJava('com.acme.checkout', 'CheckoutFlow', 'com.acme.checkout');
  assert.match(java, /package com\.acme\.checkout;/);
  assert.match(java, /public static final String ASSET_PREFIX = "bakenative\/com\.acme\.checkout";/);
  assert.match(java, /public static BakeNativeRootView createView\(Context context\)/);
  assert.match(java, /boolean fitsContent,/);
  // The view loads at the size of its container, never at the size of the display.
  assert.match(java, /load\(rootView, 0f, 0f, screen, params\);/);
  assert.doesNotMatch(java, /DisplayMetrics/);
  assert.match(java, /rootView\.setFitsContent\(fitsContent\);/);
  assert.match(java, /rootView\.setBundleAssetPrefix\(null\);\s*rootView\.loadBundle\(overrideDir,/);
  assert.match(java, /rootView\.setBundleDir\(null\);\s*rootView\.loadBundleFromAssets\(ASSET_PREFIX,/);
  assert.match(java, /rootView\.loadBundleFromAssets\(ASSET_PREFIX, widthDp, heightDp, screen, params\);/);
  assert.match(java, /public static void useUpdate\(File directory\)/);

  const xml = androidFeatureManifestXml('com.acme.checkout', 28, {
    androidUsesPermissions: ['android.permission.CAMERA'],
    androidUsesFeatures: [{ name: 'android.hardware.camera', required: false }],
  });
  assert.match(xml, /package="com\.acme\.checkout"/);
  assert.match(xml, /android:minSdkVersion="28"/);
  assert.match(xml, /<uses-permission android:name="android\.permission\.CAMERA" \/>/);
  assert.match(xml, /<uses-feature android:name="android\.hardware\.camera" android:required="false" \/>/);
  assert.doesNotMatch(xml, /<application/);
});

test('a feature POM pins the runtime separately from its own version and rejects malformed coordinates', () => {
  const dir = tempDir('bake-pom-');
  const pkg = resolveAppPackageConfig(dir, new Set(), { appId: 'com.acme.pay-now', name: 'PayNow' });
  const pom = androidFeaturePom({ ...pkg, version: '1.0.0-beta.2+test' }, '0.0.1');
  assert.match(pom, /<groupId>com\.acme\.pay_now<\/groupId>/);
  assert.match(pom, /<artifactId>pay-now<\/artifactId>/);
  assert.match(pom, /<version>1\.0\.0-beta\.2\+test<\/version>/);
  assert.match(pom, /<artifactId>bakenative<\/artifactId>\s*<version>0\.0\.1<\/version>/);
  for (const version of ['../outside', '1.0.0</version>', '1.+', '${project.version}']) {
    assert.throws(() => androidFeaturePom({ ...pkg, version }, '0.0.1'), /invalid Maven version/);
  }
});

test('AAR package ids cannot escape their asset directory even with a valid Android namespace', () => {
  const root = tempDir('bake-android-aar-id-');
  const pkg = resolveAppPackageConfig(root, new Set(), { appId: 'com.acme.checkout', name: 'Checkout' });
  for (const id of ['../outside', '..', 'nested/path', 'nested\\path', 'bad*/id']) {
    assert.throws(
      () =>
        buildPackageAar({
          pkg: { ...pkg, id },
          manifest: {},
          bundleDir: root,
          minSdk: 28,
          work: join(root, 'work'),
          outDir: join(root, 'out'),
        }),
      /invalid package id/,
    );
  }
  assert.equal(existsSync(join(root, 'work')), false);
  assert.equal(existsSync(join(root, 'out')), false);
});

test('a packaged AAR declares API 28 when the app sets no android.minSdk', { skip: !hasJavac }, async () => {
  const root = tempDir('bake-android-aar-min-');
  const out = join(root, 'dist');
  mkdirSync(join(out, 'android'), { recursive: true });
  writeFileSync(join(out, 'android/app.hbc'), 'HBC');
  writeFileSync(join(out, 'android/THIRD_PARTY_NOTICES.txt'), 'Notices\n');
  writeFileSync(join(out, 'android/THIRD_PARTY_NOTICES.json'), '{"format":1,"components":[]}\n');
  writeFileSync(
    join(out, 'android/manifest.json'),
    JSON.stringify({ hostProtocol: 1, batchDigest: 'abc', hermesBytecode: 96, requires: { modules: [], views: {} } }),
  );
  const android = resolveAppPackageConfig(root, new Set(), { appId: 'com.acme.checkout', name: 'Checkout' });
  const { android: built } = await writeAppPackages(
    { targets: ['android'], root, out },
    { android },
    { targets: { android: { ok: true } } },
  );
  const manifest = readZip(readFileSync(built!.aar!)).find((entry) => entry.name === 'AndroidManifest.xml');
  assert.match(manifest!.data().toString('utf8'), /android:minSdkVersion="28"/);
});

test(
  'buildPackageAar builds verified runtime-free feature AARs that pass bake package check and host-check',
  { skip: !hasJavac },
  () => {
    const dir = tempDir('bake-android-aar-');

    const makeFeature = (slug: string, name: string, id: string) => {
      const root = join(dir, slug);
      const bundleDir = join(root, 'dist/android');
      mkdirSync(join(bundleDir, 'assets'), { recursive: true });
      mkdirSync(join(bundleDir, 'fonts'), { recursive: true });
      writeFileSync(join(root, 'package.json'), JSON.stringify({ name: slug, version: '1.0.0' }));
      writeFileSync(join(bundleDir, 'app.hbc'), Buffer.from('HBC_FAKE_BYTES'));
      writeFileSync(join(bundleDir, 'frame.baked'), Buffer.from('BAKED_FAKE'));
      writeFileSync(join(bundleDir, 'frame.ko-KR.baked'), Buffer.from('BAKED_TRANSLATED'));
      writeFileSync(join(bundleDir, 'app.css'), '.card { padding: 12px; }\n');
      writeFileSync(join(bundleDir, 'assets/logo.png'), Buffer.from([137, 80, 78, 71]));
      writeFileSync(join(bundleDir, 'fonts/inter.ttf'), Buffer.from('TTF'));
      writeFileSync(join(bundleDir, 'THIRD_PARTY_NOTICES.txt'), 'Notices\n');
      writeFileSync(join(bundleDir, 'THIRD_PARTY_NOTICES.json'), '{"format":1,"components":[]}\n');
      const bundleManifest = {
        hostProtocol: 1,
        batchDigest: 'abc',
        hermesBytecode: 96,
        requires: { modules: [], views: {} },
      };
      writeFileSync(join(bundleDir, 'manifest.json'), JSON.stringify(bundleManifest));

      const pkg = resolveAppPackageConfig(root, new Set(), { appId: id, name });
      const manifest = packageManifest(pkg, bundleManifest);
      const outDir = join(root, 'dist/android-package');
      const { aar: aarPath, pom } = buildPackageAar({
        pkg,
        bundleDir,
        manifest,
        minSdk: 28,
        work: join(root, '.bake/package/android'),
        outDir,
      });
      return { aarPath, pom, pkg, manifest };
    };

    const checkout = makeFeature('checkout-flow', 'CheckoutFlow', 'com.acme.checkout');
    const tracker = makeFeature('delivery-card', 'DeliveryCard', 'com.acme.delivery');

    assert.ok(existsSync(checkout.aarPath));
    assert.ok(checkout.aarPath.endsWith('checkout-flow.aar'));
    assert.equal(checkout.pom, join(dir, 'checkout-flow/dist/android-package/checkout-flow.pom'));
    const pom = readFileSync(checkout.pom, 'utf8');
    assert.match(
      pom,
      /<groupId>com\.acme\.checkout<\/groupId>\s*<artifactId>checkout-flow<\/artifactId>\s*<version>1\.0\.0<\/version>/,
    );
    assert.match(pom, /<packaging>aar<\/packaging>/);
    assert.equal(pom.match(/<dependency>/g)?.length, 1);
    assert.match(pom, /<groupId>com\.bakenative<\/groupId>\s*<artifactId>bakenative<\/artifactId>/);
    assert.ok(pom.includes(`<version>${checkout.manifest.runtime.built}</version>`));
    assert.match(pom, /<scope>compile<\/scope>/);

    const buf = readFileSync(checkout.aarPath);
    const entries = new Map(readZip(buf).map((e) => [e.name, e.data()]));
    assert.ok(entries.has('AndroidManifest.xml'));
    assert.ok(entries.has('classes.jar'));
    assert.ok(entries.has('R.txt'));
    assert.ok(entries.has('proguard.txt'));
    assert.ok(entries.has('assets/bakenative/com.acme.checkout/app.hbc'));
    assert.ok(entries.has('assets/bakenative/com.acme.checkout/frame.baked'));
    assert.equal(entries.get('assets/bakenative/com.acme.checkout/frame.ko-KR.baked')?.toString(), 'BAKED_TRANSLATED');
    assert.ok(entries.has('assets/bakenative/com.acme.checkout/manifest.json'));
    assert.ok(entries.has('assets/bakenative/com.acme.checkout/BakeNativePackage.json'));
    assert.ok(entries.has('assets/bakenative/com.acme.checkout/assets/logo.png'));
    assert.ok(entries.has('assets/bakenative/com.acme.checkout/fonts/inter.ttf'));

    // classes.jar must contain ONLY the feature's compiled entry class, never com.bakenative.* runtime classes.
    const jarNames = readZip(entries.get('classes.jar')!).map((e) => e.name);
    assert.ok(jarNames.includes('com/acme/checkout/CheckoutFlow.class'));
    assert.ok(jarNames.includes('com/acme/checkout/CheckoutFlow$Configurator.class'));
    assert.ok(!jarNames.some((n) => n.startsWith('com/bakenative/') || n.startsWith('android/')));

    // A host can keep its own Activity and inject modules with a trailing lambda.
    const host = join(dir, 'Host.java');
    writeFileSync(
      host,
      `
      import android.view.ViewGroup;
      import com.acme.checkout.CheckoutFlow;
      import com.bakenative.BakeNativeRootView;
      class Host {
        BakeNativeRootView show(ViewGroup container) {
          return CheckoutFlow.mount(container, root -> root.setInitialProps(java.util.Map.of("tier", "pro")));
        }
        BakeNativeRootView showDefault(ViewGroup container) {
          return CheckoutFlow.mount(container);
        }
      }`,
    );
    const jar = join(dir, 'classes.jar');
    writeFileSync(jar, entries.get('classes.jar')!);
    const stubs = join(dir, 'checkout-flow/.bake/package/android/stub-classes');
    const consumer = spawnSync(javac, ['--release', '11', '-cp', [jar, stubs].join(delimiter), host], {
      encoding: 'utf8',
    });
    assert.equal(consumer.status, 0, consumer.stderr);

    // Embedded BakeNativePackage.json + checkAar pass with zero errors.
    assert.equal(aarPackageManifest(buf)?.id, 'com.acme.checkout');
    const report = checkAar(buf, checkout.pkg);
    assert.equal(report.ok, true, JSON.stringify(report.errors));
    assert.equal(report.errors.length, 0);

    // CLI `bake package check` and `bake package host-check` pass on both feature AARs together.
    const checkRes = spawnSync(process.execPath, [bake, 'package', 'check', checkout.aarPath], { encoding: 'utf8' });
    assert.equal(checkRes.status, 0, checkRes.stdout + checkRes.stderr);

    const hostRes = spawnSync(process.execPath, [bake, 'package', 'host-check', checkout.aarPath, tracker.aarPath], {
      encoding: 'utf8',
    });
    assert.equal(hostRes.status, 0, hostRes.stdout + hostRes.stderr);
  },
);
