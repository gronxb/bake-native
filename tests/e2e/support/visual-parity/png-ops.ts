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
 * Downsamples `source` to `targetWidth x targetHeight` using exact area (box-filter) averaging.
 * Used when Chromium renders at an iOS device's real Retina scale (e.g. 3x) to match native layout
 * metrics while comparing against a 1x-points downsampled simulator screenshot.
 */
export function downsamplePng(source: PNG, targetWidth: number, targetHeight: number): PNG {
  const tw = Math.max(1, Math.round(targetWidth));
  const th = Math.max(1, Math.round(targetHeight));
  if (source.width === tw && source.height === th) {
    const copy = new PNG({ width: tw, height: th });
    source.data.copy(copy.data);
    return copy;
  }
  const out = new PNG({ width: tw, height: th });
  const sx = source.width / tw;
  const sy = source.height / th;
  const srcData = source.data;
  const dstData = out.data;

  for (let y = 0; y < th; y++) {
    const y0 = y * sy;
    const y1 = (y + 1) * sy;
    const iy0 = Math.floor(y0);
    const iy1 = Math.min(source.height - 1, Math.ceil(y1) - 1);
    for (let x = 0; x < tw; x++) {
      const x0 = x * sx;
      const x1 = (x + 1) * sx;
      const ix0 = Math.floor(x0);
      const ix1 = Math.min(source.width - 1, Math.ceil(x1) - 1);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let totalW = 0;
      for (let py = iy0; py <= iy1; py++) {
        const wy = Math.min(y1, py + 1) - Math.max(y0, py);
        if (wy <= 0) continue;
        const rowOff = py * source.width;
        for (let px = ix0; px <= ix1; px++) {
          const wx = Math.min(x1, px + 1) - Math.max(x0, px);
          if (wx <= 0) continue;
          const w = wx * wy;
          const off = (rowOff + px) * 4;
          r += srcData[off] * w;
          g += srcData[off + 1] * w;
          b += srcData[off + 2] * w;
          a += srcData[off + 3] * w;
          totalW += w;
        }
      }
      const dstOff = (y * tw + x) * 4;
      if (totalW > 0) {
        dstData[dstOff] = Math.round(r / totalW);
        dstData[dstOff + 1] = Math.round(g / totalW);
        dstData[dstOff + 2] = Math.round(b / totalW);
        dstData[dstOff + 3] = Math.round(a / totalW);
      }
    }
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
