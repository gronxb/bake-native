import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { PNG } from 'pngjs';
import { cropPng, detectColorScheme, downsamplePng } from './png-ops.ts';

function solidPng(width: number, height: number, rgb: [number, number, number]): PNG {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    png.data[i * 4] = rgb[0];
    png.data[i * 4 + 1] = rgb[1];
    png.data[i * 4 + 2] = rgb[2];
    png.data[i * 4 + 3] = 255;
  }
  return png;
}

describe('visual-parity/png-ops', () => {
  test('cropPng copies the exact sub-rectangle pixel-for-pixel', () => {
    const src = solidPng(20, 30, [10, 20, 30]);
    // Paint a distinctive pixel at (5, 12)
    const idx = (12 * 20 + 5) * 4;
    src.data[idx] = 200;
    src.data[idx + 1] = 100;
    src.data[idx + 2] = 50;

    const cropped = cropPng(src, { x: 4, y: 10, width: 10, height: 15 });
    assert.equal(cropped.width, 10);
    assert.equal(cropped.height, 15);
    // (5, 12) in src maps to (1, 2) in cropped
    const dst = (2 * 10 + 1) * 4;
    assert.deepEqual([cropped.data[dst], cropped.data[dst + 1], cropped.data[dst + 2]], [200, 100, 50]);
    // Neighbor (0, 0) stays background
    assert.deepEqual([cropped.data[0], cropped.data[1], cropped.data[2]], [10, 20, 30]);
  });

  test('cropPng throws on empty crop', () => {
    const src = solidPng(10, 10, [0, 0, 0]);
    assert.throws(() => cropPng(src, { x: 10, y: 0, width: 5, height: 5 }));
  });

  test('detectColorScheme distinguishes light and dark backgrounds', () => {
    assert.equal(detectColorScheme(solidPng(40, 40, [255, 255, 255])), 'light');
    assert.equal(detectColorScheme(solidPng(40, 40, [244, 245, 247])), 'light');
    assert.equal(detectColorScheme(solidPng(40, 40, [35, 39, 47])), 'dark');
    assert.equal(detectColorScheme(solidPng(40, 40, [15, 23, 42])), 'dark');
  });

  test('downsamplePng box-averages 3x pixels into 1x pixels accurately', () => {
    // 6x3 source where left 3x3 block is red (240, 0, 0) and right 3x3 block has 1 row white + 2 rows black
    const src = solidPng(6, 3, [240, 0, 0]);
    for (let y = 0; y < 3; y++) {
      for (let x = 3; x < 6; x++) {
        const off = (y * 6 + x) * 4;
        const v = y === 0 ? 255 : 0;
        src.data[off] = v;
        src.data[off + 1] = v;
        src.data[off + 2] = v;
      }
    }
    const down = downsamplePng(src, 2, 1);
    assert.equal(down.width, 2);
    assert.equal(down.height, 1);
    assert.deepEqual([down.data[0], down.data[1], down.data[2], down.data[3]], [240, 0, 0, 255]);
    assert.deepEqual([down.data[4], down.data[5], down.data[6], down.data[7]], [85, 85, 85, 255]);
  });
});
