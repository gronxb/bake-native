import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = dirname(fileURLToPath(import.meta.url));
const shadcnRequire = createRequire(resolve(root, 'examples/react-shadcn/package.json'));

export default defineConfig({
  plugins: [
    {
      name: 'resolve-workspace-test-dependencies',
      resolveId(source, importer) {
        // Vite's optional peer stub would hide the installed compiler subpath from renderer tests.
        if (source === 'bake-native/compiler' && importer) return createRequire(importer).resolve(source);
        if (source.startsWith('@radix-ui/') && importer?.replaceAll('\\', '/').includes('/packages/react/')) {
          try {
            const dialog = shadcnRequire.resolve('@radix-ui/react-dialog');
            return createRequire(dialog).resolve(source);
          } catch {}
        }
        return null;
      },
    },
  ],
  test: {
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Many files spawn `bake build`, cargo and hermesc, each using every core. More workers than this
    // oversubscribe the CPU and those builds hit the 60 s timeout (11 workers on a 12-core PC: 2-4
    // timeouts per run; 4 workers: none). --maxWorkers overrides it.
    maxWorkers: 4,
    include: [
      'packages/bundler-vite/**/*.test.ts',
      'packages/compiler/**/*.test.ts',
      'packages/codegen/**/*.test.ts',
      'packages/cli/**/*.test.ts',
      'packages/core/**/*.test.ts',
      'packages/create-bake-app/**/*.test.ts',
      'packages/debugger-frontend/**/*.test.ts',
      'packages/plugin-rozenite/**/*.test.ts',
      'packages/octane/**/*.test.ts',
      'packages/react/**/*.test.ts',
      'packages/router-core/**/*.test.ts',
      'packages/testing/**/*.test.ts',
      'packages/testing-react/**/*.test.ts',
      'packages/testing-octane/**/*.test.ts',
      'tools/**/*.test.ts',
      'benchmarks/**/*.test.ts',
      'examples/android-brownfield/**/*.test.ts',
      'examples/codex-relay/**/*.test.ts',
      'examples/holo-cards/react/**/*.test.ts',
      'examples/react-coin-list/**/*.test.ts',
      'examples/web-worker/**/*.test.ts',
      'examples/webgpu/**/*.test.ts',
      'tests/**/*.test.ts',
    ],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.bake/**',
      '**/.out/**',
      '**/.cache/**',
      'packages/cli/test/bundle-compat.test.ts',
      'packages/cli/test/native.test.ts',
      'packages/core/src/virtual-window.test.ts',
      'tests/bake-config/bake-config.test.ts',
      'tests/e2e/**/web.test.ts',
      'tests/e2e/element-api/react-web-commit.test.ts',
      'tests/e2e/verify.test.ts',
      'tests/fail-closed/fail-closed.test.ts',
    ],
  },
});
