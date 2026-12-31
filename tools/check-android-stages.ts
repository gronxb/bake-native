// The Android stages of `pnpm check` (tools/check.ts): Kotlin public API, host tests, API levels.
type Step = { label: string; cmd: string; args: string[] };

export function androidStages(
  step: (label: string, cmd: string, args: string[]) => Step,
  vitest: string,
): Record<string, () => Step[]> {
  return {
    // The Kotlin public API of the Signal Engine Android host (com.bakenative) is the reviewed list.
    'kotlin-api': () => [
      step('Kotlin public API = native/android/kotlin-public-api.txt (tools/check-kotlin-api.ts)', 'node', [
        'tools/check-kotlin-api.ts',
        '--if-available',
      ]),
    ],
    'android-host': () => [
      step('Android JNI methods and AAR registration table', vitest, [
        'run',
        'tools/build-android-aar/natives.test.ts',
      ]),
      step('Android host unit and Robolectric tests', 'sh', [
        'native/android/gradlew',
        '--project-dir',
        'native/android',
        ':bakenative:testDebugUnitTest',
      ]),
      // The other modules follow with #487.
      step('Registry modules that release what they hold (tools/registry-module-tests.ts)', 'node', [
        'tools/registry-module-tests.ts',
        '--target',
        'android',
        '--module',
        'audio',
        '--module',
        'screen-utils',
      ]),
    ],
    'android-api': () => [
      step('Android API levels = tools/android-api/list.json (tools/check-android-api.ts)', 'node', [
        'tools/check-android-api.ts',
      ]),
      step('Newer Android APIs in the dex of an app that uses the AAR (tools/check-android-dex.ts)', 'node', [
        'tools/check-android-dex.ts',
      ]),
    ],
  };
}
