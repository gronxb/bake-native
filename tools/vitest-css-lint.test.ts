import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'vitest';
import { usesCssLint } from './vitest-css-lint.ts';

test('the CSS checker is built first for a test that builds an app, itself or through a helper', () => {
  const files: Record<string, string> = {
    'tests/build.test.ts': `const bake = join(repo, 'packages/cli/dist/bake.js');`,
    'tests/helper.ts': `const bin = join(repo, 'packages/cli/dist/bake.js');`,
    'tests/with-helper.test.ts': `import { app } from './helper.ts';`,
    'packages/cli/src/toolchain.ts': 'export function nativeTool() {}',
    'packages/cli/src/pure.test.ts': `import { one } from './toolchain.ts';`,
    'tools/package-files.test.ts': `const files = ['dist', '!dist/internal.js'];`,
    'tests/pure.test.ts': `import { test } from 'vitest';`,
  };
  const read = (path: string) => {
    const name = Object.keys(files).find((file) => resolve(file) === path);
    return files[name!]!;
  };
  const uses = Object.keys(files).filter((file) => file.includes('.test.') && usesCssLint(resolve(file), read));
  assert.deepEqual(uses, ['tests/build.test.ts', 'tests/with-helper.test.ts']);
});
