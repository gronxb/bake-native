import { createRequire } from 'node:module';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { tsconfigPathsPlugin } from './packages/bundler-vite/src/plugins/tsconfig-paths.ts';

const root = dirname(fileURLToPath(import.meta.url));
const shadcnRequire = createRequire(resolve(root, 'examples/react-shadcn/package.json'));

// The example's own `tsconfig.json` paths (`@/*`), as its build resolves them, for its files only.
const relayRoot = resolve(root, 'examples/codex-relay');
const relayPaths = tsconfigPathsPlugin(relayRoot);

export default defineConfig({
  plugins: [
    {
      ...relayPaths,
      resolveId(source, importer, options) {
        if (!importer || !resolve(importer).startsWith(relayRoot + sep)) return null;
        return relayPaths.resolveId.call(this, source, importer, options);
      },
    },
    {
      name: 'resolve-workspace-compiler',
      enforce: 'pre',
      resolveId(source, importer) {
        // Vite's optional peer stub would hide the installed compiler subpath from renderer tests.
        if (source === 'bake-native/compiler' && importer) return createRequire(importer).resolve(source);
        return null;
      },
    },
    {
      name: 'resolve-workspace-test-dependencies',
      resolveId(source, importer) {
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
    globalSetup: resolve(root, 'tools/vitest-css-lint.ts'),
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Many files spawn `bake build`, cargo and hermesc, each using every core. More workers than this
    // oversubscribe the CPU and those builds hit the 60 s timeout (11 workers on a 12-core PC: 2-4
    // timeouts per run; 4 workers: none). --maxWorkers overrides it.
    maxWorkers: 4,
    // Every test in the repository, so a new file runs without being named. tools/ci-tests.ts says which
    // CI job runs it; `node --test` runs the .js tests.
    include: ['**/*.test.{ts,tsx}'],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.bake/**',
      '**/.bake-check/**',
      '**/.build/**',
      '**/.out/**',
      '**/.cache/**',
      'vendor/**',
    ],
    ...(process.env.BAKE_TEST_COUNTS && {
      reporters: [
        'default',
        ...(process.env.GITHUB_ACTIONS ? ['github-actions'] : []),
        resolve(root, 'tools/vitest-counts.ts'),
      ],
    }),
  },
});
