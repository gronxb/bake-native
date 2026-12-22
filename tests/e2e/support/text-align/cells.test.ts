import { PNG } from 'pngjs';
import { expect, test } from 'vitest';
import reference from './chromium.json' with { type: 'json' };
import {
  CELL_WIDTH,
  type Cells,
  GROUPS,
  type GroupName,
  LINE_HEIGHT,
  misordered,
  misplaced,
  readCells,
} from './cells.ts';

type Rgb = readonly [number, number, number];
const CELL: Rgb = [0xcf, 0xe8, 0xff];
const INK: Rgb = [17, 24, 39];

function fill(png: PNG, x: number, y: number, width: number, height: number, color: Rgb) {
  for (let j = y; j < y + height; j++)
    for (let i = x; i < x + width; i++) png.data.set([...color, 255], (j * png.width + i) * 4);
}

/** A screenshot of the `style` group: each cell draws a word of 60 and one of 20 CSS px from `at`. */
function draw(scale: number, at: (row: number, column: number) => number, longFirst = true): PNG {
  const px = (css: number) => Math.round(css * scale);
  const png = new PNG({ width: px(402), height: px(200) });
  fill(png, 0, 0, png.width, png.height, [255, 255, 255]);
  for (let row = 0; row < GROUPS.style.length; row++) {
    for (const column of [0, 1]) {
      const [x, y] = [8 + column * (CELL_WIDTH + 12), 20 + row * 28];
      fill(png, px(x), px(y), px(CELL_WIDTH), px(LINE_HEIGHT), CELL);
      const [first, second] = longFirst ? [60, 20] : [20, 60];
      fill(png, px(x + at(row, column)), px(y + 6), px(first), px(10), INK);
      fill(png, px(x + at(row, column) + first + 5), px(y + 6), px(second), px(10), INK);
    }
  }
  return png;
}

test('reads the space beside the ink and the word order at every density', () => {
  for (const scale of [1, 2, 2.625, 3]) {
    const line = readCells(
      draw(scale, () => 4),
      'style',
    )['inline left | rtl'][0];
    expect(Math.abs(line.left - 4)).toBeLessThanOrEqual(1);
    expect(Math.abs(line.right - 71)).toBeLessThanOrEqual(1);
    expect(line.longWord).toBe('left');
    expect(
      readCells(
        draw(scale, () => 4, false),
        'style',
      )['inline left | rtl'][0].longWord,
    ).toBe('right');
  }
});

test('fails when a cell is missing', () => {
  expect(() =>
    readCells(
      draw(1, () => 4),
      'change',
    ),
  ).toThrow('expected 18 cells in the screenshot, found 8');
});

const cells = (left: number, right: number, longWord: 'left' | 'right' = 'left'): Cells => ({
  cell: [{ left, right, longWord }],
});

test('rejects the wrong side, a shifted edge, missing ink and one stray line', () => {
  const left = cells(4, 64);
  expect(misplaced(cells(4.5, 50), left)).toEqual([]);
  expect(misplaced(cells(64, 4), left)).toEqual(['cell: Chromium left (4 | 64); drawn right (64 | 4)']);
  expect(misplaced(cells(34, 34), left)).toHaveLength(1);
  expect(misplaced(cells(12, 56), left)).toHaveLength(1);
  expect(misplaced({ cell: [] }, left)).toEqual(['cell: Chromium left (4 | 64); drawn nothing']);
  expect(misplaced(cells(40, 40), cells(34, 34))).toEqual([]);
  expect(misplaced(cells(4, 64), cells(34, 34))).toHaveLength(1);

  const line = (l: number, r: number) => ({ left: l, right: r, longWord: 'left' as const });
  const wrapped = { cell: [line(4, 13), line(4, 66)] };
  expect(misplaced({ cell: [line(4, 5), line(4, 40)] }, wrapped)).toEqual([]);
  expect(misplaced({ cell: [line(4, 5), line(40, 4)] }, wrapped)).toHaveLength(1);
  expect(misplaced({ cell: [line(4, 40)] }, wrapped)).toHaveLength(1);
});

test('rejects another word order', () => {
  expect(misordered(cells(4, 64), cells(4, 64))).toEqual([]);
  expect(misordered(cells(4, 64, 'right'), cells(4, 64))).toEqual(['cell: long word left in Chromium, right drawn']);
});

test('the reference has every cell, each on the side its property and direction give', () => {
  const groups = reference.groups as unknown as Record<GroupName, Cells>;
  expect(Object.keys(groups)).toEqual(Object.keys(GROUPS));
  for (const [name, rows] of Object.entries(GROUPS) as [GroupName, readonly string[]][]) {
    expect(Object.keys(groups[name])).toEqual(rows.flatMap((row) => [`${row} | ltr`, `${row} | rtl`]));
  }
  for (const name of ['line', 'wrap', 'box', 'value', 'placeholder'] as const) {
    for (const [cell, lines] of Object.entries(groups[name])) {
      const [, align, , dir] = cell.split(' ');
      const start = dir === 'ltr' ? 'left' : 'right';
      const end = dir === 'ltr' ? 'right' : 'left';
      const wanted = align === 'start' ? start : align === 'end' ? end : align;
      for (const { left, right } of lines) {
        const drawn = Math.abs(left - right) <= 3 ? 'center' : left < right ? 'left' : 'right';
        expect(drawn, `${name}: ${cell}`).toBe(wanted);
      }
    }
  }
});
