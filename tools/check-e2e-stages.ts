// The device-free stage of `pnpm check` for the E2E helpers (tools/check.ts).
type Step = { label: string; cmd: string; args: string[] };

export function e2eStages(
  step: (label: string, cmd: string, args: string[]) => Step,
  vitest: string,
): Record<string, () => Step[]> {
  return {
    // The e2e regression tests' own pieces, with no device: targets, providers, the adb fixture,
    // the Windows engine server's mapping (packages/testing), the Android e2e helpers, and
    // the comparators the tests call (flicker pixels, parity5 judge, the a11y projection) failing
    // on what they must catch.
    'e2e-helpers': () => [
      step('@bake-native/testing unit tests (targets, providers, adb fixture, Windows engine)', vitest, [
        'run',
        'packages/testing/src/index.test.ts',
        'packages/testing/src/windows-engine.test.ts',
        'packages/testing/src/windows/',
        'packages/testing/src/stage0.test.ts',
        'packages/testing/src/simctl.test.ts',
        'tests/e2e/scenarios.test.ts',
        'tests/e2e/mobile-run.test.ts',
        'tests/e2e/android/android.test.ts',
        'tests/e2e/parity5/app-stamp.test.ts',
        'tests/e2e/parity5/platform-status.test.ts',
        'tests/e2e/android-brownfield/stress-stage.test.ts',
        'tests/e2e/android-brownfield/zoom-frames.test.ts',
        'tests/e2e/pretext-chat/coverage.test.ts',
      ]),
      step('flicker pixel diff self-test', 'node', ['tests/e2e/flicker/pixels.ts', '--selftest']),
      step('agent-device runner self-test (session lock, runner identity, shared daemon env)', 'node', [
        'tests/e2e/agent-device-runner.ts',
        'selftest',
      ]),
      step('parity5 comparator self-test', 'node', ['tests/e2e/parity5/compare.ts', '--selftest']),
      step('a11y projection self-test', 'node', ['tests/e2e/parity5/a11y-hosts.ts', '--selftest']),
    ],
  };
}
