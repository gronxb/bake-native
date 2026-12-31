import type { PNG } from 'pngjs';
import type { Rect } from './row-pixels.ts';

/** Two colors as `#rrggbb`. */
export interface DrawnColors {
  readonly background: string;
  readonly text: string;
}

/**
 * The colors of the text in `box` and of the plain ground behind it. The ground is the most common color,
 * the text is the one farthest from it: the inside of a stem. So the letters must be large and bold enough
 * to have pixels without a mixed edge. `box` counts in the units of `viewportWidth`.
 */
export function drawnColors(png: PNG, box: Rect, viewportWidth: number): DrawnColors {
  if (!(viewportWidth > 0) || !Number.isFinite(viewportWidth)) {
    throw new Error(`Expected a positive viewport width, got ${viewportWidth}`);
  }
  const scale = png.width / viewportWidth;
  // One pixel inside the box: the edge of a box between two pixels is a mix of both colors.
  const x0 = Math.max(0, Math.ceil(box.x * scale) + 1);
  const x1 = Math.min(png.width, Math.floor((box.x + box.width) * scale) - 1);
  const y0 = Math.max(0, Math.ceil(box.y * scale) + 1);
  const y1 = Math.min(png.height, Math.floor((box.y + box.height) * scale) - 1);
  if (x0 >= x1 || y0 >= y1) throw new Error(`The box is not on the screenshot: ${JSON.stringify(box)}`);

  const seen = new Map<number, number>();
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const color = png.data.readUIntBE((y * png.width + x) * 4, 3);
      seen.set(color, (seen.get(color) ?? 0) + 1);
    }
  }
  const [background] = [...seen].reduce((most, next) => (next[1] > most[1] ? next : most));
  const distance = (color: number) =>
    [16, 8, 0].reduce((sum, shift) => sum + (((color >> shift) & 255) - ((background >> shift) & 255)) ** 2, 0);
  const text = [...seen.keys()].reduce((far, next) => (distance(next) > distance(far) ? next : far));
  const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;
  return { background: hex(background), text: hex(text) };
}
