// The type of the `ref` of a TextInput, a ScrollView and a Touchable, the same cases for each renderer (types/cases.tsx).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';

const here = import.meta.dirname;
const tsc = join(here, '../../node_modules/typescript/bin/tsc');
const expected = readFileSync(join(here, 'types/cases.tsx'), 'utf8')
  .split('\n')
  .flatMap((line, i) => (line.includes('// expect-error') ? [i + 1] : []));

for (const renderer of ['react', 'octane'])
  test.concurrent(`${renderer}: each component takes the ref that it fills`, async () => {
    const project = join(here, `types/tsconfig.${renderer}.json`);
    const output = await new Promise<string>((done) =>
      execFile(process.execPath, [tsc, '-p', project, '--pretty', 'false'], (_error, stdout) => done(stdout)),
    );
    const errors = output.split('\n').filter((line) => /^\S.*error TS/.test(line));
    const lines = errors.map((line) => Number(/cases\.tsx\((\d+),/.exec(line)?.[1]));
    assert.equal(expected.length, 5);
    assert.deepEqual([...new Set(lines)], expected, output);
  });
