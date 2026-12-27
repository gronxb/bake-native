import { PNG } from 'pngjs';
import { expect, test } from 'vitest';
import { contrast, type Rgb, textOnBackground } from './text-contrast.ts';

const box = { x: 0, y: 0, width: 10, height: 10 };

/** A picture of 20 x 20 pixels for 10 x 10 points, with a bar of `text` and a softer edge beside it. */
function picture(background: Rgb, text: Rgb): PNG {
  const png = new PNG({ width: 20, height: 20 });
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 20; x++) {
      const edge = text.map((value, k) => Math.round((value + background[k]) / 2));
      const color = x === 8 || x === 9 ? text : x === 10 ? edge : background;
      png.data.set([...color, 255], (y * 20 + x) * 4);
    }
  }
  return png;
}

test('contrast goes from 1 to 21', () => {
  expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
  expect(contrast([255, 255, 255], [0, 0, 0])).toBeCloseTo(21, 5);
  expect(contrast([12, 34, 56], [12, 34, 56])).toBe(1);
});

test('finds the text and its background, not the soft edge', () => {
  expect(textOnBackground(picture([248, 250, 252], [0, 0, 0]), box, 10)).toEqual({
    background: [248, 250, 252],
    text: [0, 0, 0],
  });
  expect(textOnBackground(picture([11, 14, 20], [255, 255, 255]), box, 10)).toEqual({
    background: [11, 14, 20],
    text: [255, 255, 255],
  });
});

test('white text on a nearly white page has almost no contrast', () => {
  const { text, background } = textOnBackground(picture([248, 250, 252], [255, 255, 255]), box, 10);
  expect(contrast(text, background)).toBeLessThan(1.1);
});

test('refuses a box that is not on the picture', () => {
  expect(() => textOnBackground(picture([0, 0, 0], [9, 9, 9]), { ...box, x: 40 }, 10)).toThrow(/not on the screenshot/);
});
