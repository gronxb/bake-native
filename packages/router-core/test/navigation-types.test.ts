// pnpm exec vitest run packages/router-core/test/navigation-types.test.ts
// The `@ts-expect-error` lines of these files say something only when `tsc` reads them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const path = (file: string) => fileURLToPath(new URL(`../../../${file}`, import.meta.url));

test('router paths, params, search fields and transitions have the declared types', () => {
  const run = spawnSync(
    process.execPath,
    [
      path('node_modules/typescript/bin/tsc'),
      ...['--ignoreConfig', '--noEmit', '--strict', '--module', 'nodenext', '--target', 'es2022', '--pretty', 'false'],
      path('packages/router-core/test/navigation.types.ts'),
      path('tests/e2e/router/hooks.types.ts'),
    ],
    { cwd: path(''), encoding: 'utf8' },
  );
  assert.equal(run.status, 0, run.stdout + run.stderr);
});
