import { expect, it } from 'vitest';
import { expectTouchIn, touchLine } from './touch-point.ts';

const box = { x: 40, y: 100, width: 96, height: 56 };

it('says the box and the touch point', () => {
  expect(touchLine('Menu', box, { x: 88, y: 128 })).toBe('Menu: box x 40 to 136, y 100 to 156, touch at 88, 128');
});

it('accepts a touch in the box', () => {
  expect(() => expectTouchIn('Menu', box, { x: 88, y: 128 })).not.toThrow();
});

it.each([
  ['above', { x: 88, y: 99 }],
  ['below', { x: 88, y: 157 }],
  ['left', { x: 39, y: 128 }],
  ['right', { x: 137, y: 128 }],
  ['on the edge', { x: 88, y: 100 }],
])('refuses a touch %s', (_where, at) => {
  expect(() => expectTouchIn('Menu', box, at)).toThrow('The touch is beside its target. Menu: box x 40 to 136');
});
