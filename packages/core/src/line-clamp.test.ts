import { expect, test } from 'vitest';
import { lineClampStyle } from './line-clamp.js';

const box = (lines: number) => ({ display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical' });

test('a limit of lines clips the text and ends it in an ellipsis', () => {
  for (const lines of [1, 2]) {
    expect(lineClampStyle(undefined, lines)).toEqual({ textOverflow: 'ellipsis', overflow: 'hidden', ...box(lines) });
    expect(lineClampStyle({ color: 'red' }, lines)).toEqual({
      textOverflow: 'ellipsis',
      color: 'red',
      overflow: 'hidden',
      ...box(lines),
    });
  }
});

test("the app's own textOverflow wins", () => {
  expect(lineClampStyle({ textOverflow: 'clip' }, 1).textOverflow).toBe('clip');
  expect(lineClampStyle({ textOverflow: undefined }, 1).textOverflow).toBe('ellipsis');
});

test('a host that clamps by numberOfLines gets no display, which would show a hidden text', () => {
  expect(lineClampStyle({ display: 'none' }, 1, true)).toEqual({
    textOverflow: 'ellipsis',
    display: 'none',
    overflow: 'hidden',
  });
});

test("a style object keeps the app's display: none, and no other display", () => {
  expect(lineClampStyle({ display: 'none' }, 2).display).toBe('none');
  expect(lineClampStyle({ display: 'block' }, 2).display).toBe('-webkit-box');
});

test("a style text keeps the app's display: none, and no other display", () => {
  for (const style of ['display:none', 'color:red; DISPLAY : None ;', 'display:block;display:none'])
    expect(lineClampStyle(style, 2)).not.toContain('-webkit-box;');
  for (const style of ['display:block', 'display:none;display:block', '--display:none'])
    expect(lineClampStyle(style, 2)).toContain(';display:-webkit-box;');
});

test('a style text keeps its declarations, and its own text-overflow comes later', () => {
  expect(lineClampStyle('text-overflow:clip;color:red', 2)).toBe(
    'text-overflow:ellipsis;text-overflow:clip;color:red;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical',
  );
  expect(lineClampStyle('color:red', 2, true)).toBe('text-overflow:ellipsis;color:red;overflow:hidden');
});

test('no limit returns the same style, and a style is never changed in place', () => {
  const style = Object.freeze({ color: 'red' });
  for (const lines of [undefined, null, 0, -1, 1.5, '2']) expect(lineClampStyle(style, lines as any)).toBe(style);
  expect(lineClampStyle(style, 1)).not.toBe(style);
});

test('a hidden text gets no display, which would show it, unless the app wrote one', () => {
  for (const style of [undefined, { color: 'red' }, { display: undefined }, 'color:red', '--display:flex'])
    expect(lineClampStyle(style, 2, false, true)).toBe(style);
  expect(lineClampStyle({ display: 'none' }, 2, false, true).display).toBe('none');
  expect(lineClampStyle({ display: 'flex' }, 2, false, true).display).toBe('-webkit-box');
  expect(lineClampStyle('display:none', 2, false, true)).not.toContain('-webkit-box;');
  expect(lineClampStyle('display:flex', 2, false, true)).toContain(';display:-webkit-box;');
  expect(lineClampStyle(undefined, 2, false, false).display).toBe('-webkit-box');
});
