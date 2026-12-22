// Pure pixel inspection helpers for asserting single-row horizontal layout inside a control
// whose accessible role collapses child text on Apple AX (e.g. macOS AXButton / iOS UIButton).
import type { PNG } from 'pngjs';

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface RowInkSummary {
  /** Background luminance estimated from the control's interior pixels. */
  readonly backgroundLuminance: number;
  /** Foreground ink pixels in the left quarter of the control's middle band. */
  readonly leftInk: number;
  /** Foreground ink pixels in the right quarter of the control's middle band. */
  readonly rightInk: number;
  /** Foreground ink pixels spilling into the gap strictly below the control's bottom border. */
  readonly belowOverflowInk: number;
}

const INK_DELTA = 20;

function luminance(png: PNG, x: number, y: number): number {
  const i = (y * png.width + x) * 4;
  return 0.299 * png.data[i] + 0.587 * png.data[i + 1] + 0.114 * png.data[i + 2];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function countInk(png: PNG, bgLum: number, x0: number, y0: number, x1: number, y1: number): number {
  const ix0 = clamp(Math.floor(x0), 0, png.width);
  const iy0 = clamp(Math.floor(y0), 0, png.height);
  const ix1 = clamp(Math.ceil(x1), ix0, png.width);
  const iy1 = clamp(Math.ceil(y1), iy0, png.height);
  let ink = 0;
  for (let y = iy0; y < iy1; y++) {
    for (let x = ix0; x < ix1; x++) {
      if (Math.abs(luminance(png, x, y) - bgLum) >= INK_DELTA) ink++;
    }
  }
  return ink;
}

/**
 * Inspects a single-row control box (in logical units matching `viewportWidth`) inside `png`.
 * Uses `scale = png.width / viewportWidth` so Web, Windows GPUI, macOS GPUI, iOS, and Android
 * map control coordinates to screenshot pixels identically without platform branching.
 */
export function measureSingleRowInk(png: PNG, box: Rect, viewportWidth: number): RowInkSummary {
  if (!(viewportWidth > 0) || !Number.isFinite(viewportWidth)) {
    throw new Error(`Expected a positive viewport width, got ${viewportWidth}`);
  }
  const scale = png.width / viewportWidth;
  const px = {
    x: box.x * scale,
    y: box.y * scale,
    width: box.width * scale,
    height: box.height * scale,
  };

  // Inset past the 1px border and rounded corners to estimate the interior fill luminance.
  const inset = Math.max(2, Math.round(3 * scale));
  const innerX0 = clamp(Math.floor(px.x + inset), 0, png.width);
  const innerX1 = clamp(Math.ceil(px.x + px.width - inset), innerX0, png.width);
  const innerY0 = clamp(Math.floor(px.y + inset), 0, png.height);
  const innerY1 = clamp(Math.ceil(px.y + px.height - inset), innerY0, png.height);

  const hist = new Uint32Array(256);
  let total = 0;
  for (let y = innerY0; y < innerY1; y++) {
    for (let x = innerX0; x < innerX1; x++) {
      hist[Math.round(luminance(png, x, y))]++;
      total++;
    }
  }
  let bgLum = 255;
  if (total > 0) {
    let seen = 0;
    const mid = total >> 1;
    for (let v = 0; v < 256; v++) {
      seen += hist[v];
      if (seen > mid) {
        bgLum = v;
        break;
      }
    }
  }

  // Middle vertical band (25%..75% of the button height) checks left and right horizontal ends.
  const bandY0 = px.y + px.height * 0.25;
  const bandY1 = px.y + px.height * 0.75;
  const leftEnd = px.x + px.width * 0.25;
  const rightStart = px.x + px.width * 0.75;

  const leftInk = countInk(png, bgLum, px.x + inset, bandY0, leftEnd, bandY1);
  const rightInk = countInk(png, bgLum, rightStart, bandY0, px.x + px.width - inset, bandY1);

  // Check the empty gap strictly below the button's bottom border (3..11 logical units below):
  // when `flex-row` is missing, stacked children overflow out of the fixed `h-9` box into this gap.
  const belowY0 = px.y + px.height + Math.max(2, Math.round(3 * scale));
  const belowY1 = px.y + px.height + Math.max(4, Math.round(11 * scale));
  const belowOverflowInk = countInk(png, bgLum, px.x + inset, belowY0, px.x + px.width - inset, belowY1);

  return { backgroundLuminance: bgLum, leftInk, rightInk, belowOverflowInk };
}
