// The web List and docs site stages of `pnpm check` (tools/check.ts).
type Step = { label: string; cmd: string; args: string[]; env?: Record<string, string> };

/** Where the docs build puts bake-core as WebAssembly (docs/scripts/build-studio-wasm.ts). */
export const STUDIO_WASM = 'docs/public/studio/bake-core.wasm';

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
      // `bake-css` and `bake-core` against Chromium: computed values and boxes.
      step(
        'CSS values and layout as in Chromium (tools/conformance/css-diff)',
        'node',
        ['tools/conformance/css-diff/run-chromium-diff.ts'],
        { env: toolsCargo },
      ),
      step('the Tailwind sheet of examples/shadcn is up to date', 'node', ['examples/shadcn/tailwind.ts', '--check'], {
        env: toolsCargo,
      }),
    ],
    docs: () => [
      // Its Studio WASM and demo app builds use cargo: the tools target, not the one the Rust tests lock.
      step(
        'docs site build (pnpm docs:build)',
        'pnpm',
        ['--filter', '@bake-native/docs', '--fail-if-no-match', 'build'],
        { env: toolsCargo },
      ),
      // After the build: the checked-in file can be older than the core of the branch.
      step(
        'a var() next to its own side, in the bake-core the docs build made',
        vitest,
        ['run', 'tests/style-order/core.test.ts', 'tests/style-order/custom-properties.test.ts'],
        { env: { BAKE_CORE_WASM: STUDIO_WASM } },
      ),
      step('Bake Inspector Playwright E2E (tests/e2e/bake-studio/web.ts)', 'node', [
        'tests/e2e/bake-studio/web.ts',
        '--skip-wasm-build',
      ]),
    ],
  };
}
