import { PNG } from 'pngjs';
import { expect, test } from 'vitest';
import { inkSpan } from './ink-span.ts';

const BOX = { x: 10, y: 10, width: 100, height: 20 };

/** A white picture, 200 x 40 units at two pixels a unit, with the grey `BOX` and `ink` on it. */
function picture(ink: { x: number; width: number; colour: number }[]): PNG {
  const png = new PNG({ width: 400, height: 80 });
  png.data.fill(255);
  const paint = (x: number, y: number, width: number, height: number, colour: number) => {
    for (let py = y * 2; py < (y + height) * 2; py++) {
      for (let px = x * 2; px < (x + width) * 2; px++)
        png.data.fill(colour, (py * 400 + px) * 4, (py * 400 + px) * 4 + 3);
    }
  };
  paint(BOX.x, BOX.y, BOX.width, BOX.height, 238);
  for (const { x, width, colour } of ink) paint(x, 15, width, 5, colour);
  return png;
}

test('inkSpan goes from the first to the last column with ink, gaps included', () => {
  const letters = [
    { x: 20, width: 2, colour: 17 },
    { x: 58, width: 2, colour: 17 },
  ];
  expect(inkSpan(picture(letters), BOX, 200)).toBeCloseTo(0.4);
});

test('inkSpan is 0 without ink, and leaves out ink outside the box and a faint shade', () => {
  expect(inkSpan(picture([]), BOX, 200)).toBe(0);
  expect(
    inkSpan(
      picture([
        { x: 150, width: 10, colour: 0 },
        { x: 40, width: 10, colour: 230 },
      ]),
      BOX,
      200,
    ),
  ).toBe(0);
});

test('inkSpan refuses a box that is not on the picture and a viewport without a width', () => {
  expect(() => inkSpan(picture([]), { ...BOX, y: 100 }, 200)).toThrow('not on the screenshot');
  expect(() => inkSpan(picture([]), BOX, 0)).toThrow('positive viewport width');
});
