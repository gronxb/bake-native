// Cross-engine text anti-aliasing verification using Chromium's no-glyph capture (`NO_TEXT_CSS`).
// Every platform rasterizes glyph edges with its own engine (DirectWrite, CoreText, Minikin/HWUI,
// Skia). Instead of loosening box/color tolerances, this module isolates glyph ink pixels inside
// Chromium's text boxes and verifies each text node's color mix, ink mass ratio, and ink centroid
// position. Missing text, wrong colors, wrong fonts/weights, line-wrap changes, and >=1px shifts
// are rejected and reported as ordinary diff pixels.
import type { PNG } from 'pngjs';
import type { CssBox } from './chromium-pool.ts';
import type { NativePlatform } from './geometry.ts';

export type Rgba = readonly [number, number, number, number];

export interface TextBox extends CssBox {
  readonly color: Rgba;
}

export interface TextAaBounds {
  /** Dilation radius (device px) around Chromium glyph pixels to cover subpixel AA fringes. */
  readonly inkRadius: number;
  /** Acceptable native-ink / chromium-ink mass ratio range per text node. */
  readonly minInkRatio: number;
  readonly maxInkRatio: number;
  /** Max allowed horizontal ink centroid shift along the line (CSS px). */
  readonly maxShiftAlongCss: number;
  /** Max allowed vertical ink centroid shift across the line (CSS px). */
  readonly maxShiftAcrossCss: number;
  /** Max per-channel coverage spread across RGB channels (rejects wrong text colors). */
  readonly maxSpread: number;
  /** Max fraction of glyph pixels whose native color falls off the bg->fg segment. */
  readonly maxOffSegmentRatio: number;
  /** Minimum bg-to-fg channel delta (0-255) needed to compute reliable coverage. */
  readonly minContrast: number;
}

export interface TextNodeResult {
  readonly index: number;
  readonly ok: boolean;
  readonly inkRatio: number;
  readonly shiftCss: readonly [number, number];
  readonly offSegmentRatio: number;
  readonly why?: string;
}

export interface TextAaResult {
  /** Returns true only for validated glyph pixels belonging to passing text nodes. */
  readonly allow: (x: number, y: number) => boolean;
  readonly totalNodes: number;
  readonly passedNodes: number;
  readonly failedNodes: readonly TextNodeResult[];
}

/**
 * Platform-calibrated text AA bounds.
 * - Windows / macOS: same-OS Chromium reference, tight ink ratio and sub-pixel shift bounds.
 * - iOS / Android: cross-engine (CoreText / Minikin vs host Skia) allows slight stem-weight
 *   rasterization difference while still rejecting >=1 CSS px shifts, wrong colors, and wraps.
 */
export function textAaBoundsFor(platform: NativePlatform): TextAaBounds {
  if (platform === 'windows' || platform === 'macos') {
    return {
      inkRadius: 1,
      minInkRatio: 0.82,
      maxInkRatio: 1.22,
      maxShiftAlongCss: 0.55,
      maxShiftAcrossCss: 0.35,
      maxSpread: 0.32,
      maxOffSegmentRatio: 0.12,
      minContrast: 20,
    };
  }
  return {
    inkRadius: 2,
    minInkRatio: 0.72,
    maxInkRatio: 1.32,
    maxShiftAlongCss: 0.65,
    maxShiftAcrossCss: 0.45,
    maxSpread: 0.35,
    maxOffSegmentRatio: 0.15,
    minContrast: 20,
  };
}

interface CoverageSample {
  readonly a: number;
  readonly lo: number;
  readonly hi: number;
}

function measureCoverage(
  img: PNG,
  bgImg: PNG,
  x: number,
  y: number,
  fg: Rgba,
  minContrast: number,
  bgOff?: readonly [number, number, number] | null,
): CoverageSample | null {
  const i = (y * img.width + x) * 4;
  const j = (y * bgImg.width + x) * 4;
  const alpha = fg[3] / 255;
  let lo = Infinity;
  let hi = -Infinity;
  let sum = 0;
  let count = 0;

  for (let c = 0; c < 3; c++) {
    const bg = bgImg.data[j + c] + (bgOff ? bgOff[c] : 0);
    const target = bg + (fg[c] - bg) * alpha;
    const d = target - bg;
    if (Math.abs(d) < minContrast) continue;
    const cov = (img.data[i + c] - bg) / d;
    if (cov < lo) lo = cov;
    if (cov > hi) hi = cov;
    sum += cov;
    count++;
  }
  return count > 0 ? { a: sum / count, lo, hi } : null;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Evaluates glyph pixels across `textBoxes` using the native capture, Chromium capture, and
 * Chromium no-text capture. Returns an `allow(x, y)` predicate for `comparePixels`.
 */
export function evaluateTextAa(
  nativePng: PNG,
  webPng: PNG,
  noTextPng: PNG,
  textBoxes: readonly TextBox[],
  scale: number,
  bounds: TextAaBounds,
): TextAaResult {
  const W = Math.min(nativePng.width, webPng.width, noTextPng.width);
  const H = Math.min(nativePng.height, webPng.height, noTextPng.height);
  if (W <= 0 || H <= 0 || textBoxes.length === 0) {
    return { allow: () => false, totalNodes: 0, passedNodes: 0, failedNodes: [] };
  }

  const pad = Math.max(1, Math.ceil(scale));
  const prepared = textBoxes
    .map((box, origIndex) => {
      const fx0 = Math.floor(box.x * scale) - pad;
      const fy0 = Math.floor(box.y * scale) - pad;
      const fx1 = Math.ceil((box.x + box.width) * scale) + pad;
      const fy1 = Math.ceil((box.y + box.height) * scale) + pad;
      const x0 = Math.max(0, fx0);
      const y0 = Math.max(0, fy0);
      const x1 = Math.min(W, fx1);
      const y1 = Math.min(H, fy1);
      return {
        origIndex,
        color: box.color,
        x0,
        y0,
        x1,
        y1,
        area: Math.max(0, x1 - x0) * Math.max(0, y1 - y0),
        clippedEdge: fx0 < 0 || fy0 < 0 || fx1 > W || fy1 > H,
      };
    })
    .filter((b) => b.area > 0 && b.color[3] > 0);

  if (prepared.length === 0) {
    return { allow: () => false, totalNodes: 0, passedNodes: 0, failedNodes: [] };
  }

  // Assign pixels largest-to-smallest so nested text boxes own their pixels.
  const owner = new Int32Array(W * H).fill(-1);
  const order = prepared.map((_, idx) => idx).sort((a, b) => prepared[b].area - prepared[a].area);
  for (const k of order) {
    const b = prepared[k];
    for (let y = b.y0; y < b.y1; y++) {
      owner.fill(k, y * W + b.x0, y * W + b.x1);
    }
  }

  // Locate Chromium glyph ink pixels (`|web - noText| > 2`) and dilate by `inkRadius` within owner.
  const ink = new Uint8Array(W * H);
  const R = bounds.inkRadius;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      const own = owner[idx];
      if (own < 0) continue;
      const i = (y * webPng.width + x) * 4;
      const j = (y * noTextPng.width + x) * 4;
      const d = Math.max(
        Math.abs(webPng.data[i] - noTextPng.data[j]),
        Math.abs(webPng.data[i + 1] - noTextPng.data[j + 1]),
        Math.abs(webPng.data[i + 2] - noTextPng.data[j + 2]),
      );
      if (d > 2) {
        for (let dy = -R; dy <= R; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= H) continue;
          for (let dx = -R; dx <= R; dx++) {
            const xx = x + dx;
            if (xx >= 0 && xx < W && owner[yy * W + xx] === own) {
              ink[yy * W + xx] = 1;
            }
          }
        }
      }
    }
  }

  // Per-node background offset (matching `tests/e2e/parity5/compare.ts` `bgOff`): on macOS
  // display-profile captures, solid dark surfaces can differ from Chromium sRGB by 3-9/255
  // (still within the 12/255 pixel threshold). Reading native glyph coverage relative to the
  // node's median non-ink background delta keeps ink ratios accurate without relaxing colors.
  const MAX_BG_OFFSET = 12;
  const bgOff: (readonly [number, number, number] | null)[] = prepared.map((b, k) => {
    const d0: number[] = [];
    const d1: number[] = [];
    const d2: number[] = [];
    for (let y = b.y0; y < b.y1; y++) {
      for (let x = b.x0; x < b.x1; x++) {
        const idx = y * W + x;
        if (ink[idx] || owner[idx] !== k) continue;
        const i = (y * nativePng.width + x) * 4;
        const j = (y * webPng.width + x) * 4;
        d0.push(nativePng.data[i] - webPng.data[j]);
        d1.push(nativePng.data[i + 1] - webPng.data[j + 1]);
        d2.push(nativePng.data[i + 2] - webPng.data[j + 2]);
      }
    }
    if (d0.length < 16) return null;
    const med = (arr: number[]) => {
      arr.sort((a, c) => a - c);
      return arr[arr.length >> 1];
    };
    const off: readonly [number, number, number] = [med(d0), med(d1), med(d2)];
    if (off[0] === 0 && off[1] === 0 && off[2] === 0) return null;
    if (Math.abs(off[0]) > MAX_BG_OFFSET || Math.abs(off[1]) > MAX_BG_OFFSET || Math.abs(off[2]) > MAX_BG_OFFSET) {
      return null;
    }
    return off;
  });

  const stats = prepared.map(() => ({
    inkW: 0,
    inkN: 0,
    xw: 0,
    yw: 0,
    xn: 0,
    yn: 0,
    px: 0,
    offSegment: 0,
  }));
  const candidateOk = new Uint8Array(W * H);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      if (!ink[idx]) continue;
      const k = owner[idx];
      const fg = prepared[k].color;
      const cw = measureCoverage(webPng, noTextPng, x, y, fg, bounds.minContrast);
      const cn = measureCoverage(nativePng, noTextPng, x, y, fg, bounds.minContrast, bgOff[k]);
      if (!cw || !cn) continue;

      const s = stats[k];
      s.px++;
      const wCov = clamp01(cw.a);
      s.inkW += wCov;
      s.xw += x * wCov;
      s.yw += y * wCov;

      const onSeg = cn.lo >= -0.18 && cn.hi <= 1.18 && cn.hi - cn.lo <= bounds.maxSpread;
      if (onSeg) {
        const nCov = clamp01(cn.a);
        s.inkN += nCov;
        s.xn += x * nCov;
        s.yn += y * nCov;
        candidateOk[idx] = 1;
      } else {
        s.offSegment++;
      }
    }
  }

  const nodePassed = new Uint8Array(prepared.length);
  const failedNodes: TextNodeResult[] = [];
  let totalNodes = 0;
  let passedNodes = 0;

  for (let k = 0; k < prepared.length; k++) {
    const s = stats[k];
    if (s.px === 0 || s.inkW < 1) continue;
    totalNodes++;
    const offRatio = s.offSegment / s.px;
    const inkRatio = s.inkN / s.inkW;
    const dxCss = s.inkN > 0 ? (s.xn / s.inkN - s.xw / s.inkW) / scale : Infinity;
    const dyCss = s.inkN > 0 ? (s.yn / s.inkN - s.yw / s.inkW) / scale : Infinity;

    let why: string | undefined;
    if (offRatio > bounds.maxOffSegmentRatio) {
      why = `color mismatch (${(offRatio * 100).toFixed(1)}% off-segment)`;
    } else if (inkRatio < bounds.minInkRatio || inkRatio > bounds.maxInkRatio) {
      why = `ink ratio ${inkRatio.toFixed(2)} outside [${bounds.minInkRatio}, ${bounds.maxInkRatio}]`;
    } else if (Math.abs(dxCss) > bounds.maxShiftAlongCss || Math.abs(dyCss) > bounds.maxShiftAcrossCss) {
      why = `centroid shift (${dxCss.toFixed(2)}, ${dyCss.toFixed(2)}) CSS px`;
    }

    if (!why) {
      nodePassed[k] = 1;
      passedNodes++;
    } else {
      failedNodes.push({
        index: prepared[k].origIndex,
        ok: false,
        inkRatio,
        shiftCss: [dxCss, dyCss],
        offSegmentRatio: offRatio,
        why,
      });
    }
  }

  const allow = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= W || y >= H) return false;
    const idx = y * W + x;
    if (!candidateOk[idx]) return false;
    const k = owner[idx];
    return k >= 0 && nodePassed[k] === 1;
  };

  return { allow, totalNodes, passedNodes, failedNodes };
}
