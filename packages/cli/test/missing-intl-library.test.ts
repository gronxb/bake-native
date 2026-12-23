// An app that uses Intl.PluralRules and the like needs `libbakeapp-intl.so`. A package without it builds and
// installs, and throws at the first use, so the build has to stop.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { checkAar } from '../src/aar-check.ts';
import { writeZip } from '../src/build-android-package.ts';
import { buildAndroidApp } from '../src/mobile-android-build.ts';
import { resolveAppPackageConfig } from '../src/package.ts';

const intl = { version: '2.3.3-bake.1', locales: ['ko', 'en'], apis: ['PluralRules', 'ListFormat'] };

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'bake-missing-intl-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

function intlErrors(manifest: object, extra: Record<string, string> = {}) {
  const pkg = resolveAppPackageConfig(tempDir(), new Set(), { appId: 'com.acme.pay', name: 'Pay' });
  const aar = writeZip({ [`assets/bakenative/${pkg.id}/manifest.json`]: JSON.stringify(manifest), ...extra });
  return checkAar(aar, pkg).errors.filter((e) => e.code === 'intl-library-missing');
}

test('an AAR whose bundle needs the Intl library is refused without it, and the error names the APIs and a way out', () => {
  const [error, ...rest] = intlErrors({ intl });
  assert.equal(rest.length, 0);
  assert.match(error.message, /Intl\.PluralRules, Intl\.ListFormat/);
  assert.match(error.message, /libbakeapp-intl\.so/);
  assert.match(error.fix, /Intl\.PluralRules: choose the plural form in the app's translations/);
  assert.match(error.fix, /Intl\.ListFormat: join the items/);
});

test('an AAR that has the library for every ABI, or needs none, is not refused', () => {
  assert.deepEqual(intlErrors({}), []);
  assert.deepEqual(intlErrors({ intl }, { 'jni/arm64-v8a/libbakeapp-intl.so': 'native' }), []);
  // One ABI without the library is a phone where the app throws.
  const [error] = intlErrors(
    { intl },
    { 'jni/arm64-v8a/libbakeapp-intl.so': 'native', 'jni/armeabi-v7a/libpay_other.so': 'native' },
  );
  assert.match(error.message, /armeabi-v7a/);
});

test('an app that needs the Intl library is refused when its APK or app bundle lacks it on one ABI', () => {
  const build = (aab: boolean, libs: string[]) => {
    const root = tempDir();
    const base = aab ? 'base/' : '';
    const files = Object.fromEntries(libs.map((lib) => [`${base}lib/${lib}`, 'native']));
    const out = join(root, 'android/app/build/outputs', aab ? 'bundle/release/app-release.aab' : 'apk/debug/app.apk');
    mkdirSync(join(root, 'sdk'));
    const exec = () => {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(
        out,
        writeZip({ [`${base}assets/bakenative/app/manifest.json`]: JSON.stringify({ intl }), ...files }),
      );
    };
    const env = { ANDROID_HOME: join(root, 'sdk'), BAKE_ANDROID_MAVEN: join(root, 'maven') };
    return () =>
      buildAndroidApp(
        { root, aab, abi: 'arm64-v8a,armeabi-v7a' } as Parameters<typeof buildAndroidApp>[0],
        { env, platform: 'linux', exec } as unknown as Parameters<typeof buildAndroidApp>[1],
      );
  };
  const host = ['arm64-v8a/libbakenative.so', 'armeabi-v7a/libbakenative.so'];
  for (const aab of [false, true]) {
    assert.throws(build(aab, host), /Intl\.PluralRules, Intl\.ListFormat.*arm64-v8a, armeabi-v7a/s);
    assert.throws(build(aab, [...host, 'arm64-v8a/libbakeapp-intl.so']), /Intl\.PluralRules.*armeabi-v7a/s);
    assert.ok(build(aab, [...host, 'arm64-v8a/libbakeapp-intl.so', 'armeabi-v7a/libbakeapp-intl.so'])());
  }
});
