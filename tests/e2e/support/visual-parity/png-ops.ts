// Pure PNG cropping and background color-scheme detection helpers built on pngjs.
import { PNG } from 'pngjs';
import type { RectPx } from './geometry.ts';

/** Extracts a rectangular sub-image from `source`. */
export function cropPng(source: PNG, rect: RectPx): PNG {
  const x0 = Math.max(0, Math.min(source.width, Math.round(rect.x)));
  const y0 = Math.max(0, Math.min(source.height, Math.round(rect.y)));
  const x1 = Math.max(x0, Math.min(source.width, Math.round(rect.x + rect.width)));
  const y1 = Math.max(y0, Math.min(source.height, Math.round(rect.y + rect.height)));
  const width = x1 - x0;
  const height = y1 - y0;
  if (width <= 0 || height <= 0) {
    throw new Error(`cropPng: empty crop ${JSON.stringify(rect)} on ${source.width}x${source.height} image`);
  }
  const out = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    const srcStart = ((y0 + y) * source.width + x0) * 4;
    const dstStart = y * width * 4;
    source.data.copy(out.data, dstStart, srcStart, srcStart + width * 4);
  }
  return out;
}

/**
 * Estimates whether a rendered screen used a light or dark color scheme by sampling background
 * pixels near the four corners (inset by 4px to avoid borders/rounded corners).
 */
export function detectColorScheme(png: PNG): 'light' | 'dark' {
  const { width, height, data } = png;
  if (width < 12 || height < 12) return 'light';
  const inset = Math.min(8, Math.floor(Math.min(width, height) / 4));
  const points: [number, number][] = [
    [inset, inset],
    [width - 1 - inset, inset],
    [inset, height - 1 - inset],
    [width - 1 - inset, height - 1 - inset],
    [Math.floor(width / 2), height - 1 - inset],
  ];
  let sumLum = 0;
  for (const [x, y] of points) {
    const i = (y * width + x) * 4;
    sumLum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  return sumLum / points.length < 128 ? 'dark' : 'light';
}
