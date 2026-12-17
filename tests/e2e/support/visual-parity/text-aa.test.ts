import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { evaluateTextAa, textAaBoundsFor, type TextBox } from './text-aa.ts';

function solidPng(width: number, height: number, r: number, g: number, b: number): PNG {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = r;
    png.data[i + 1] = g;
    png.data[i + 2] = b;
    png.data[i + 3] = 255;
  }
  return png;
}

function paintBar(png: PNG, x0: number, y0: number, w: number, h: number, r: number, g: number, b: number): void {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || y < 0 || x >= png.width || y >= png.height) continue;
      const i = (y * png.width + x) * 4;
      png.data[i] = r;
      png.data[i + 1] = g;
      png.data[i + 2] = b;
      png.data[i + 3] = 255;
    }
  }
}

describe('visual-parity/text-aa', () => {
  const boxes: TextBox[] = [{ x: 4, y: 4, width: 32, height: 16, color: [0, 0, 0, 255] }];
  const bounds = textAaBoundsFor('android');

  it('allows glyph edge AA differences when position, color, and ink mass match', () => {
    const bg = solidPng(40, 24, 255, 255, 255);
    const web = solidPng(40, 24, 255, 255, 255);
    const nat = solidPng(40, 24, 255, 255, 255);
    // Simulate a black vertical glyph stroke with gray AA fringe differing slightly in native.
    paintBar(web, 10, 6, 4, 10, 0, 0, 0);
    paintBar(web, 9, 6, 1, 10, 140, 140, 140);
    paintBar(web, 14, 6, 1, 10, 140, 140, 140);

    paintBar(nat, 10, 6, 4, 10, 0, 0, 0);
    paintBar(nat, 9, 6, 1, 10, 100, 100, 100);
    paintBar(nat, 14, 6, 1, 10, 100, 100, 100);

    const res = evaluateTextAa(nat, web, bg, boxes, 1, bounds);
    expect(res.totalNodes).toBe(1);
    expect(res.passedNodes).toBe(1);
    expect(res.failedNodes).toEqual([]);
    expect(res.allow(9, 10)).toBe(true);
    expect(res.allow(14, 10)).toBe(true);
    // Outside the glyph stroke is NOT allowed.
    expect(res.allow(2, 2)).toBe(false);
    expect(res.allow(25, 10)).toBe(false);
  });

  it('rejects a 2 CSS px shifted glyph', () => {
    const bg = solidPng(40, 24, 255, 255, 255);
    const web = solidPng(40, 24, 255, 255, 255);
    const nat = solidPng(40, 24, 255, 255, 255);
    paintBar(web, 10, 6, 4, 10, 0, 0, 0);
    paintBar(nat, 12, 6, 4, 10, 0, 0, 0);

    const res = evaluateTextAa(nat, web, bg, boxes, 1, bounds);
    expect(res.passedNodes).toBe(0);
    expect(res.failedNodes).toHaveLength(1);
    expect(res.failedNodes[0].why).toMatch(/centroid shift|ink ratio/);
    expect(res.allow(10, 10)).toBe(false);
  });

  it('rejects wrong text color', () => {
    const bg = solidPng(40, 24, 255, 255, 255);
    const web = solidPng(40, 24, 255, 255, 255);
    const nat = solidPng(40, 24, 255, 255, 255);
    paintBar(web, 10, 6, 4, 10, 0, 0, 0);
    // Native drew bright red instead of black.
    paintBar(nat, 10, 6, 4, 10, 230, 20, 20);

    const res = evaluateTextAa(nat, web, bg, boxes, 1, bounds);
    expect(res.passedNodes).toBe(0);
    expect(res.failedNodes[0].why).toContain('color mismatch');
    expect(res.allow(11, 10)).toBe(false);
  });

  it('rejects missing text on native', () => {
    const bg = solidPng(40, 24, 255, 255, 255);
    const web = solidPng(40, 24, 255, 255, 255);
    const nat = solidPng(40, 24, 255, 255, 255);
    paintBar(web, 10, 6, 4, 10, 0, 0, 0);

    const res = evaluateTextAa(nat, web, bg, boxes, 1, bounds);
    expect(res.passedNodes).toBe(0);
    expect(res.failedNodes[0].why).toContain('ink ratio');
    expect(res.allow(11, 10)).toBe(false);
  });
});
