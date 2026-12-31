import type { PNG } from 'pngjs';
import type { Rect } from './row-pixels.ts';

export type Rgb = [number, number, number];

function luminance([r, g, b]: Rgb): number {
  const linear = (value: number) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** The contrast ratio of two colors (WCAG 2), 1 to 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/**
 * What a reader sees in `box`: the most common color is the background, and the color that stands out most from it is
 * the text. Without text both are the same. `box` counts in the units of `viewportWidth`.
 */
export function textOnBackground(png: PNG, box: Rect, viewportWidth: number): { text: Rgb; background: Rgb } {
  const scale = png.width / viewportWidth;
  // One pixel inside the box: the edge of a box between two pixels is a mix of both colors.
  const x0 = Math.max(0, Math.ceil(box.x * scale) + 1);
  const x1 = Math.min(png.width, Math.floor((box.x + box.width) * scale) - 1);
  const y0 = Math.max(0, Math.ceil(box.y * scale) + 1);
  const y1 = Math.min(png.height, Math.floor((box.y + box.height) * scale) - 1);
  if (!(x0 < x1 && y0 < y1)) throw new Error(`The box is not on the screenshot: ${JSON.stringify(box)}`);

  const seen = new Map<number, number>();
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * png.width + x) * 4;
      const color = (png.data[i] << 16) | (png.data[i + 1] << 8) | png.data[i + 2];
      seen.set(color, (seen.get(color) ?? 0) + 1);
    }
  }
  const rgb = (color: number): Rgb => [color >> 16, (color >> 8) & 255, color & 255];
  let most = 0;
  let background: Rgb = [0, 0, 0];
  for (const [color, count] of seen) if (count > most) [most, background] = [count, rgb(color)];
  let text = background;
  for (const color of seen.keys()) {
    if (contrast(rgb(color), background) > contrast(text, background)) text = rgb(color);
  }
  return { text, background };
}
