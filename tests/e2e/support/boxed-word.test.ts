import { PNG } from 'pngjs';
import { expect, test } from 'vitest';
import { readBoxedWord } from './boxed-word.ts';

/** Rows of characters, each a pixel: `#` a letter, `o` the box, `.` the page. */
function picture(...rows: string[]) {
  const png = new PNG({ width: rows[0].length, height: rows.length });
  const colors = { '#': [29, 78, 216], o: [255, 204, 0], '.': [255, 255, 255] };
  rows.forEach((row, y) =>
    [...row].forEach((c, x) => png.data.set([...colors[c as keyof typeof colors], 255], (y * png.width + x) * 4)),
  );
  return png;
}

test('a box between two words, with its padding', () => {
  const png = picture('....oooooo....', '.##.oo##oo.##.', '....oooooo....');
  expect(readBoxedWord(png, { x: 0, y: 0, width: 14, height: 3 }, 1)).toEqual({
    box: { left: 4, right: 10 },
    before: 2,
    inside: 2,
    after: 2,
    padding: 2,
  });
});

test('the numbers are CSS px at any scale', () => {
  const png = picture('....oooooo....', '.##.oo##oo.##.');
  const read = readBoxedWord(png, { x: 0, y: 0, width: 7, height: 1 }, 2);
  expect([read.box, read.padding]).toEqual([{ left: 2, right: 5 }, 1]);
});

test('a text that lost its box has letters and no box', () => {
  const png = picture('..............', '.##.##.##.....');
  expect(readBoxedWord(png, { x: 0, y: 0, width: 14, height: 2 }, 1)).toEqual({
    before: 6,
    inside: 0,
    after: 0,
    padding: 0,
  });
});

test('only the line that is asked for counts', () => {
  const png = picture('.oo.', '....');
  expect(readBoxedWord(png, { x: 0, y: 1, width: 4, height: 1 }, 1).box).toBeUndefined();
});
