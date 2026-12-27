import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const path = (file: string) => fileURLToPath(new URL(`../../../${file}`, import.meta.url));

test('the types of Picker take the props that the build takes', () => {
  const run = spawnSync(
    process.execPath,
    [
      path('node_modules/typescript/bin/tsc'),
      ...['--ignoreConfig', '--noEmit', '--strict', '--skipLibCheck', '--module', 'nodenext', '--target', 'es2022'],
      ...['--pretty', 'false', path('packages/react/test/picker.types.ts')],
    ],
    { cwd: path(''), encoding: 'utf8' },
  );
  assert.equal(run.status, 0, run.stdout + run.stderr);
});
