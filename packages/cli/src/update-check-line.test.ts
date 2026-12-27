import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { updateCheckLines } from './update-check-line.ts';

test.each([
  ['ios', '.xcframework'],
  ['android', '.aar'],
])('a build of the %s package ends with the command that checks an update', (target, file) => {
  expect(updateCheckLines([target], 'dist', resolve('app'))).toEqual([
    `Before you publish this as an update: npx bake release check dist/${target} --against <the ${file} you shipped>`,
  ]);
});

test('a target without a feature package has no such line', () => {
  expect(updateCheckLines(['web', 'mac', 'windows'], 'dist')).toEqual([]);
});
