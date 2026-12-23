// One number for the lowest Android version. TypeScript reads ANDROID_MIN_SDK of @bake-native/codegen; Gradle, Rust
// and the app template cannot, so they are compared with it here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { ANDROID_MIN_SDK } from '../packages/codegen/src/link/types.ts';
import { ANDROID_MIN_SDK as CLI_MIN_SDK } from '../packages/cli/cli/config/types.ts';
import { ANDROID_RUNTIME } from '../packages/cli/src/third-party.ts';

const root = join(import.meta.dirname, '..');
const GRADLE = /minSdk = (\d+)/;

const COPIES: [file: string, value: RegExp][] = [
  ['native/android/bakenative/build.gradle.kts', GRADLE],
  ['native/android/bakenative-demo/build.gradle.kts', GRADLE],
  ['native/android/registry-modules/build.gradle.kts', GRADLE],
  ['examples/android-brownfield/app/build.gradle.kts', GRADLE],
  ['tests/android-runtime-aar/app/build.gradle.kts', GRADLE],
  ['tools/android-api/consumer/build.gradle.kts', GRADLE],
  ['packages/create-bake-app/templates/base/android/app/build.gradle.kts', /min-sdk"\)[\s\S]*?\.getOrElse\((\d+)\)/],
  ['native/rust/crates/bake-css/src/support.rs', /ANDROID_DEFAULT_MIN_SDK: u32 = (\d+);/],
  ['tools/check-android-api.ts', /^const MIN_SDK = (\d+);/m],
  ['tools/check-android-dex.ts', /^const MIN_SDK = (\d+);/m],
];

test('the lowest Android version is Android 9 (API 28), the same number in the CLI and codegen', () => {
  assert.equal(ANDROID_MIN_SDK, 28);
  assert.equal(CLI_MIN_SDK, ANDROID_MIN_SDK);
  assert.equal(ANDROID_RUNTIME.minSdk, ANDROID_MIN_SDK);
});

for (const [file, value] of COPIES)
  test(`${file} has the same lowest Android version`, () => {
    const found = value.exec(readFileSync(join(root, file), 'utf8'));
    assert.ok(found, `${file}: no value found`);
    assert.equal(Number(found[1]), ANDROID_MIN_SDK);
  });

test('an app theme for Android 9 has a parent that Android 9 has', () => {
  for (const app of ['examples/android-brownfield', 'packages/create-bake-app/templates/base/android']) {
    const theme = (folder: string) => readFileSync(join(root, app, 'app/src/main/res', folder, 'themes.xml'), 'utf8');
    assert.doesNotMatch(theme('values'), /DayNight|enforceNavigationBarContrast/, app);
    assert.match(theme('values-v29'), /parent="@android:style\/Theme\.DeviceDefault\.DayNight"/, app);
  }
});
