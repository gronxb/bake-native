import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'vitest';

test('the types take a signal in style where it works and refuse it elsewhere', () => {
  const typescript = createRequire(import.meta.url).resolve('typescript/package.json');
  const flags =
    '--ignoreConfig --noEmit --strict --skipLibCheck --module esnext --moduleResolution bundler --target es2022';
  execFileSync(
    process.execPath,
    [join(dirname(typescript), 'bin/tsc'), ...flags.split(' '), join(import.meta.dirname, 'signal-style.types.ts')],
    { encoding: 'utf8' },
  );
});
