// pnpm exec vitest run tests/fail-closed/style-types.test.ts
// What the type of `style` takes and refuses, the same cases for each renderer (types/style/cases.tsx).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const tsc = fileURLToPath(new URL('../../node_modules/typescript/bin/tsc', import.meta.url));
const cases = new URL('./types/style/cases.tsx', import.meta.url);
const expected = readFileSync(cases, 'utf8')
  .split('\n')
  .flatMap((line, i) => (line.includes('// expect-error') ? [i + 1] : []));

for (const renderer of ['react', 'octane'])
  test.concurrent(`${renderer}: an interface and CSS variables fit \`style\`, a misspelled name does not`, async () => {
    const project = fileURLToPath(new URL(`./types/style/tsconfig.${renderer}.json`, import.meta.url));
    const output = await new Promise<string>((done) =>
      execFile(process.execPath, [tsc, '-p', project, '--pretty', 'false'], (_error, stdout) => done(stdout)),
    );
    const errors = output.split('\n').filter((line) => /^\S.*error TS/.test(line));
    const lines = errors.map((line) => Number(/cases\.tsx\((\d+),/.exec(line)?.[1]));
    assert.ok(expected.length > 10);
    assert.deepEqual([...new Set(lines)], expected, output);
  });
