// The web List and docs site stages of `pnpm check` (tools/check.ts).
type Step = { label: string; cmd: string; args: string[]; env?: Record<string, string> };

export function webStages(
  step: (label: string, cmd: string, args: string[], extra?: { env?: Record<string, string> }) => Step,
  vitest: string,
  toolsCargo: Record<string, string>,
): Record<string, () => Step[]> {
  return {
    'web-virtual': () => [
      step('build tests/virtual (web)', 'node', [
        'packages/cli/dist/bake.js',
        'build',
        '--root',
        'tests/virtual',
        '--target',
        'web',
      ]),
      step('List on the web (WebKit scroll positions)', 'node', ['tests/parity/virtual-web.ts']),
    ],
    docs: () => [
      // Its Studio WASM and demo app builds use cargo: the tools target, not the one the Rust tests lock.
      step(
        'docs site build (pnpm docs:build)',
        'pnpm',
        ['--filter', '@bake-native/docs', '--fail-if-no-match', 'build'],
        { env: toolsCargo },
      ),
      step('Bake Inspector Playwright E2E (tests/e2e/bake-studio/web.ts)', 'node', [
        'tests/e2e/bake-studio/web.ts',
        '--skip-wasm-build',
      ]),
    ],
  };
}
