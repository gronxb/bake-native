import { PNG } from 'pngjs';
import { expect, test } from 'vitest';
import { measureSingleRowInk } from './row-pixels.ts';

function makePng(width: number, height: number, fill: [number, number, number]): PNG {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = fill[0];
    png.data[i + 1] = fill[1];
    png.data[i + 2] = fill[2];
    png.data[i + 3] = 255;
  }
  return png;
}

function paintRect(png: PNG, x0: number, y0: number, w: number, h: number, color: [number, number, number]) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const i = (y * png.width + x) * 4;
      png.data[i] = color[0];
      png.data[i + 1] = color[1];
      png.data[i + 2] = color[2];
    }
  }
}

test('measureSingleRowInk sees left and right ink and zero overflow for a horizontal row (light and dark, 2x scale)', () => {
  for (const [bg, fg] of [
    [
      [255, 255, 255],
      [80, 80, 80],
    ],
    [
      [12, 12, 12],
      [180, 180, 180],
    ],
  ] as const) {
    const scale = 2;
    const png = makePng(402 * scale, 120 * scale, [...bg]);
    // Search button at (16, 20, 370, 36) in logical units, icon on left, ⌘K on right.
    paintRect(png, 28 * scale, 30 * scale, 16 * scale, 16 * scale, [...fg]);
    paintRect(png, 344 * scale, 28 * scale, 24 * scale, 20 * scale, [...fg]);

    const res = measureSingleRowInk(png, { x: 16, y: 20, width: 370, height: 36 }, 402);
    expect(res.leftInk).toBeGreaterThan(0);
    expect(res.rightInk).toBeGreaterThan(0);
    expect(res.belowOverflowInk).toBe(0);
  }
});

test('measureSingleRowInk detects a stacked-column regression (centered ink, empty sides, overflow below)', () => {
  const png = makePng(402, 120, [255, 255, 255]);
  // Centered stacked items spilling out below y=20+36=56 into y=58..68.
  paintRect(png, 170, 22, 60, 16, [80, 80, 80]);
  paintRect(png, 150, 44, 100, 16, [80, 80, 80]);
  paintRect(png, 185, 62, 30, 16, [80, 80, 80]);

  const res = measureSingleRowInk(png, { x: 16, y: 20, width: 370, height: 36 }, 402);
  expect(res.leftInk).toBe(0);
  expect(res.rightInk).toBe(0);
  expect(res.belowOverflowInk).toBeGreaterThan(0);
});
