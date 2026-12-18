import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

type Rgb = readonly [number, number, number];
type Blob = { x: number; y: number; width: number; height: number; pixels: number };

// Match either exact sRGB or Display P3 converted triplets with tight tolerance so
// macOS/iOS Display P3 screenshots pass while unrelated colors (e.g. #00897b) never match.
const SWATCH_BLUE: readonly Rgb[] = [
  [37, 99, 235],
  [54, 98, 227],
];
const SWATCH_GREEN: readonly Rgb[] = [
  [16, 185, 129],
  [85, 182, 133],
];
const SWATCH_ROSE: readonly Rgb[] = [
  [225, 29, 72],
  [207, 54, 76],
];

function largestColorBlob(png: PNG, targets: readonly Rgb[], tolerance = 20): Blob | null {
  const { width, height, data } = png;
  const matches = (i: number) => {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    for (const [tr, tg, tb] of targets) {
      if (Math.abs(r - tr) <= tolerance && Math.abs(g - tg) <= tolerance && Math.abs(b - tb) <= tolerance) {
        return true;
      }
    }
    return false;
  };
  const seen = new Uint8Array(width * height);
  let best: Blob | null = null;
  for (let start = 0; start < width * height; start++) {
    if (seen[start] || !matches(start)) continue;
    let x0 = width;
    let y0 = height;
    let x1 = 0;
    let y1 = 0;
    let pixels = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % width;
      const y = (i - x) / width;
      pixels++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (const j of [i - 1, i + 1, i - width, i + width]) {
        if (j >= 0 && j < width * height && !seen[j] && Math.abs((j % width) - x) <= 1 && matches(j)) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    const blob: Blob = { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1, pixels };
    if (!best || blob.pixels > best.pixels) best = blob;
  }
  return best;
}

test(
  'inline SVG resolves fill from document CSS classes and var() custom properties',
  { tags: [...scenarioTags('images-react'), 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'images-react');
    await expect(screen.getByText('Images', { exact: true }).first()).toBeVisible();

    // Scroll to the sentinel below svg-fill-stage so the full 36px swatches stay well above the
    // bottom fold even on compact mobile viewports (667-740px tall).
    const stage = screen.getByTestId('svg-fill-stage');
    const sentinel = screen.getByTestId('svg-fill-sentinel');
    await scrollPageUntilVisible(screen, isMobile(platform), sentinel);
    await expect(stage).toBeVisible();
    await expect(sentinel).toBeVisible();

    const png = PNG.sync.read(readFileSync(await app.screenshot('svg-fill-css-var')));
    const blue = largestColorBlob(png, SWATCH_BLUE);
    const green = largestColorBlob(png, SWATCH_GREEN);
    const rose = largestColorBlob(png, SWATCH_ROSE);

    for (const [label, blob] of [
      ['root <svg class="svg-fill-class"> (#2563eb)', blue],
      ['root <svg fill="var(--svg-brand-green)"> (#10b981)', green],
      ['child <path class="svg-fill-child-var"> overriding fill="#000000" (#e11d48)', rose],
    ] as const) {
      expect(blob, `${label}: expected colored pixels, not black fallback`).not.toBeNull();
      expect(blob!.pixels, `${label}: expected a solid 36x36 swatch, got ${JSON.stringify(blob)}`).toBeGreaterThan(400);
      const aspect = blob!.width / blob!.height;
      expect(aspect, `${label}: expected square swatch, got ${JSON.stringify(blob)}`).toBeGreaterThan(0.75);
      expect(aspect, `${label}: expected square swatch, got ${JSON.stringify(blob)}`).toBeLessThan(1.35);
    }

    expect(
      blue!.x,
      `swatches must be left-to-right: blue=${JSON.stringify(blue)} green=${JSON.stringify(green)}`,
    ).toBeLessThan(green!.x);
    expect(
      green!.x,
      `swatches must be left-to-right: green=${JSON.stringify(green)} rose=${JSON.stringify(rose)}`,
    ).toBeLessThan(rose!.x);
    expect(Math.abs(blue!.y - green!.y), 'swatches must align horizontally').toBeLessThan(16);
    expect(Math.abs(green!.y - rose!.y), 'swatches must align horizontally').toBeLessThan(16);
  },
);
