import { PNG } from 'pngjs';
import { expect, test } from 'vitest';
import { drawnColors } from './drawn-colors.ts';

const BOX = { x: 10, y: 10, width: 40, height: 20 };
type Color = [number, number, number];

/** A white picture, 60 x 40 units at two pixels a unit: a ground in `BOX`, and a stem with mixed edges. */
function picture(ground: Color, stem?: Color): PNG {
  const png = new PNG({ width: 120, height: 80 });
  png.data.fill(255);
  const paint = (x0: number, x1: number, color: Color) => {
    for (let y = 20; y < 60; y++) for (let x = x0; x < x1; x++) png.data.set(color, (y * 120 + x) * 4);
  };
  paint(20, 100, ground);
  if (stem) {
    paint(40, 48, ground.map((v, i) => (v + stem[i]) >> 1) as Color);
    paint(42, 46, stem);
  }
  return png;
}

test('drawnColors gives the ground and the inside of a stem, not its edges', () => {
  expect(drawnColors(picture([224, 231, 255], [127, 29, 29]), BOX, 60)).toEqual({
    background: '#e0e7ff',
    text: '#7f1d1d',
  });
});

test('drawnColors sees a stem that is one step lighter', () => {
  expect(drawnColors(picture([224, 231, 255], [128, 29, 29]), BOX, 60).text).toBe('#801d1d');
});

test('drawnColors gives the ground twice without a text, and fails outside the picture', () => {
  expect(drawnColors(picture([0, 0, 9]), BOX, 60)).toEqual({ background: '#000009', text: '#000009' });
  expect(() => drawnColors(picture([0, 0, 9]), { ...BOX, x: 90 }, 60)).toThrow('not on the screenshot');
  expect(() => drawnColors(picture([0, 0, 9]), BOX, 0)).toThrow('positive viewport width');
});
