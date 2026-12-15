import { expect, test } from 'vitest';
import { coveredByKeyboard } from './reach.ts';

test('a control needs a drag when the keyboard covers its bottom edge or all of it', () => {
  expect(coveredByKeyboard({ x: 0, y: 500, width: 100, height: 40 }, 600)).toBe(false);
  expect(coveredByKeyboard({ x: 0, y: 560, width: 100, height: 40 }, 600)).toBe(false);
  expect(coveredByKeyboard({ x: 0, y: 570, width: 100, height: 40 }, 600)).toBe(true);
  expect(coveredByKeyboard(null, 600)).toBe(true);
});
