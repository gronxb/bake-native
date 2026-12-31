import { expect, test } from 'vitest';
import { webSourceOrder, withPlaceholderColor } from './style-order.js';

test('a style that is ordered twice has the texts of the first time', () => {
  const once = webSourceOrder({ padding: 5, paddingTop: '3px' });
  expect(once).toEqual({
    padding: '5px/*padding:5px;paddingTop:3px*/',
    paddingTop: '3px/*padding:5px;paddingTop:3px*/',
  });
  expect(webSourceOrder({ ...once })).toEqual(once);
});

test('a placeholder color joins the style, and no color leaves the style alone', () => {
  const style = { color: 'red' };
  expect(withPlaceholderColor(style, undefined)).toBe(style);
  expect(withPlaceholderColor(style, '#33669980')).toEqual({ color: 'red', '--bake-placeholder-color': '#33669980' });
  expect(style).toEqual({ color: 'red' });
  expect(withPlaceholderColor(undefined, 'red')).toEqual({ '--bake-placeholder-color': 'red' });
  expect(withPlaceholderColor('color:red', 'blue')).toBe('color:red;--bake-placeholder-color:blue');
});
