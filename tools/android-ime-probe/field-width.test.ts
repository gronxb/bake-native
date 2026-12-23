import { expect, test } from 'vitest';
// @ts-expect-error: a plain script without types
import { check, compare, read } from './field-width.mjs';

/** Widths as the engine computes them: `x` px for an 'x', `asc` px for the ascent. */
function widths(xs: Record<string, number>, asc = 39) {
  const all = new Map<string, number>();
  for (const [font, x] of Object.entries(xs)) {
    const char = Math.max(x, Math.round(x));
    const of = (size: number) => Math.ceil(char * size + Math.max(0, asc - char));
    all.set(`ruler-${font}`, Math.ceil(x * 30));
    for (const name of ['empty-8', 'korean-8']) all.set(`${name}-${font}`, of(8));
    all.set(`korean-30-${font}`, of(30));
    if (font === 'sans') all.set('default-sans', of(20));
  }
  return all.set('fixed', 525);
}
const good = () => widths({ sans: 18.23, bold: 18.72, mono: 22.06 });

test('widths of the font pass, also with an x of about half a pixel', () => {
  expect(check(good())).toEqual([]);
  for (const x of [18.48, 18.5, 18.52]) expect(check(widths({ sans: x, bold: x, mono: 22.06 }))).toEqual([]);
});

test('one width for all fonts, a width of the Korean text and a missing field fail', () => {
  expect(check(good().set('korean-30-sans', 701))).not.toEqual([]);
  expect(check(good().set('korean-8-bold', 240))).not.toEqual([]);
  const missing = good();
  missing.delete('fixed');
  expect(check(missing)).toEqual(['not on the screen: fixed']);
  expect(check(new Map())).toHaveLength(1);
});

test('one pixel of difference is reported', () => {
  expect(compare(good(), good())).toEqual([]);
  expect(compare(good(), good().set('korean-8-mono', 1))).toHaveLength(1);
});

test('names are read with and without a package', () => {
  const node = (id: string) =>
    `<node index="0" resource-id="${id}" class="android.widget.EditText" bounds="[21,100][221,140]" />`;
  expect([...read(node('empty-8-sans') + node('a.b:id/fixed') + node('other'))]).toEqual([
    ['empty-8-sans', 200],
    ['fixed', 200],
  ]);
});
