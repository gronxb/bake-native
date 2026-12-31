import type { PNG } from 'pngjs';
import type { Rect } from './row-pixels.ts';

const INK_DELTA = 40;

/**
 * How wide the text in `box` is drawn, from its first to its last column with ink, as a share of the
 * width of the box. 0 when nothing is drawn. `box` counts in the units of `viewportWidth`. The most
 * common brightness in the box is its background, so the box needs a plain one and no border.
 */
export function inkSpan(png: PNG, box: Rect, viewportWidth: number): number {
  if (!(viewportWidth > 0) || !Number.isFinite(viewportWidth)) {
    throw new Error(`Expected a positive viewport width, got ${viewportWidth}`);
  }
  const scale = png.width / viewportWidth;
  // One pixel inside the box: the edge of a box between two pixels is a mix of both colours.
  const x0 = Math.max(0, Math.ceil(box.x * scale) + 1);
  const x1 = Math.min(png.width, Math.floor((box.x + box.width) * scale) - 1);
  const y0 = Math.max(0, Math.ceil(box.y * scale) + 1);
  const y1 = Math.min(png.height, Math.floor((box.y + box.height) * scale) - 1);
  if (x0 >= x1 || y0 >= y1) throw new Error(`The box is not on the screenshot: ${JSON.stringify(box)}`);

  const brightness = (x: number, y: number) => {
    const i = (y * png.width + x) * 4;
    return Math.round(0.299 * png.data[i] + 0.587 * png.data[i + 1] + 0.114 * png.data[i + 2]);
  };
  const seen = new Uint32Array(256);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) seen[brightness(x, y)]++;
  const background = seen.indexOf(Math.max(...seen));

  let first = -1;
  let last = -1;
  for (let x = x0; x < x1; x++) {
    for (let y = y0; y < y1; y++) {
      if (Math.abs(brightness(x, y) - background) < INK_DELTA) continue;
      if (first < 0) first = x;
      last = x;
      break;
    }
  }
  return first < 0 ? 0 : (last - first + 1) / (box.width * scale);
}
