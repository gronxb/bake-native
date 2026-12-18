import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

type ColorMatch = (r: number, g: number, b: number) => boolean;

// Matches #dc2626 (red), #2563eb (blue), #16a34a (fallback green) with generous tolerance for
// platform color-space conversion / screenshot compression.
const IS_RED: ColorMatch = (r, g, b) => r > 180 && g < 80 && b < 80;
const IS_BLUE: ColorMatch = (r, g, b) => b > 190 && r < 90 && g < 140;
const IS_GREEN: ColorMatch = (r, g, b) => g > 130 && r < 100 && b < 110 && g - r > 50 && g - b > 40;

/** Largest solid filled rectangle matching `match` in screenshot pixels (ignores tiny OS window controls). */
function largestSolidSwatch(png: PNG, match: ColorMatch): { width: number; height: number; area: number } | null {
  const { width, height, data } = png;
  const seen = new Uint8Array(width * height);
  let best: { width: number; height: number; area: number } | null = null;
  for (let start = 0; start < width * height; start++) {
    if (seen[start]) continue;
    const o = start * 4;
    if (!match(data[o], data[o + 1], data[o + 2])) continue;
    let x0 = width;
    let y0 = height;
    let x1 = 0;
    let y1 = 0;
    let count = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % width;
      const y = (i - x) / width;
      count++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (const j of [i - 1, i + 1, i - width, i + width]) {
        if (j < 0 || j >= width * height || seen[j] || Math.abs((j % width) - x) > 1) continue;
        const jo = j * 4;
        if (match(data[jo], data[jo + 1], data[jo + 2])) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    // Swatch is at least 80x36 CSS px (>= 60x24 physical px on any 1x+ screen) and solid filled.
    if (w >= 60 && h >= 24 && count / (w * h) > 0.85 && (!best || count > best.area)) {
      best = { width: w, height: h, area: count };
    }
  }
  return best;
}

test(
  'parent CSS custom property updates repaint and relayout var() descendants immediately',
  { tags: [...scenarioTags('mount-listener-react'), 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'mount-listener-react');
    await expect(screen.getByText('Theme: red, width: 80px')).toBeVisible();

    const readShot = async (name: string) => PNG.sync.read(readFileSync(await app.screenshot(name)));

    // 1. Initial red swatch (#dc2626) via parent class `.var-red { --swatch-bg: #dc2626 }`
    const redPng = await readShot('css-var-red');
    expect(largestSolidSwatch(redPng, IS_RED), 'initial swatch paints red').not.toBeNull();
    expect(largestSolidSwatch(redPng, IS_BLUE), 'initial swatch is not blue').toBeNull();

    // 2. Toggle parent class to `.var-blue` -> descendant repaints blue (#2563eb)
    await screen.getByRole('button', 'Switch var theme').tap();
    await expect(screen.getByText('Theme: blue, width: 80px')).toBeVisible();
    const bluePng = await readShot('css-var-blue');
    expect(largestSolidSwatch(bluePng, IS_BLUE), 'swatch repaints blue when parent --swatch-bg changes').not.toBeNull();
    expect(largestSolidSwatch(bluePng, IS_RED), 'old red fill is gone after parent update').toBeNull();

    // 3. Remove parent `--swatch-bg` -> descendant restores var() fallback green (#16a34a)
    await screen.getByRole('button', 'Switch var theme').tap();
    await expect(screen.getByText('Theme: fallback, width: 80px')).toBeVisible();
    const fallbackPng = await readShot('css-var-fallback');
    expect(
      largestSolidSwatch(fallbackPng, IS_GREEN),
      'swatch restores green var() fallback when parent removes --swatch-bg',
    ).not.toBeNull();
    expect(largestSolidSwatch(fallbackPng, IS_BLUE), 'old blue fill is gone after removing var').toBeNull();

    // 4. Update parent inline `--swatch-w` from 80px to 160px -> grandchild relayouts to 2x width
    const narrowBox = await screen.getByTestId('css-var-swatch').boundingBox();
    await screen.getByRole('button', 'Toggle var width').tap();
    await expect(screen.getByText('Theme: fallback, width: 160px')).toBeVisible();
    const wideBox = await screen.getByTestId('css-var-swatch').boundingBox();
    expect(
      wideBox.width / narrowBox.width,
      'grandchild width doubles when parent inline --swatch-w changes',
    ).toBeCloseTo(2.0, 1);
  },
);
