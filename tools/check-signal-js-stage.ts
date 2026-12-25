// The `signal-js` stage of `pnpm check` (tools/check.ts): Signal Engine tests that run on Node alone.
// No CI job names this stage, so tools/ci-tests.ts gives its files to the `unit-tests` job (Linux). A test
// that needs a native program belongs to `signal-engine`, which CI runs on macOS.
type Step = { label: string; cmd: string; args: string[]; env?: Record<string, string> };

export function signalJsStage(
  step: (label: string, cmd: string, args: string[], extra?: { env?: Record<string, string> }) => Step,
  vitest: string,
  toolsCargo: Record<string, string>,
): Record<string, () => Step[]> {
  return {
    'signal-js': () => [
      step(
        'Signal protocol, React and Octane on the mock host, resumable code, Base UI catalog',
        vitest,
        [
          'run',
          ...['signal', 'properties', 'input-props'].map((n) => `packages/core/src/signal/${n}.test.ts`),
          'packages/react/src/native-host.test.ts',
          'packages/octane/src/signal/adapter.test.ts',
          'packages/octane/src/renderer.test.ts',
          'packages/octane/src/primitives.test.ts',
          'packages/cli/test/resumable.test.ts',
          'packages/cli/test/formatjs-resumable.test.ts',
          'tests/e2e/react-shadcn-base/catalog.test.ts',
        ],
        // The Octane primitives build web apps, which run the CSS linter.
        { env: toolsCargo },
      ),
    ],
  };
}
