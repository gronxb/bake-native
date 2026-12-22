import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

type ColorMatch = (r: number, g: number, b: number) => boolean;

// Matches the unclipped green menu card (#16a34a, optionally dimmed slightly by the upper
// rgba(0,0,0,0.15) backdrop) with tolerance for display color-space conversion.
const IS_MENU_GREEN: ColorMatch = (r, g, b) => g > 95 && r < 90 && g - r > 40 && g - b > 25;
// Matches the light page surface (#ffffff under rgba(0,0,0,0.15) ≈ rgb(217,217,217)).
const IS_LIGHT_SURFACE: ColorMatch = (r, g, b) => r > 180 && g > 180 && b > 180;
// Matches the dark page surface (#1e293b under rgba(0,0,0,0.15) ≈ rgb(25,35,50)), rejecting solid black (0,0,0).
const IS_DARK_SLATE: ColorMatch = (r, g, b) => b > 32 && b - r > 8 && r < 60 && g < 70;

function countMatchingPixels(png: PNG, match: ColorMatch): number {
  const { width, height, data } = png;
  let count = 0;
  for (let i = 0; i < width * height * 4; i += 4) {
    if (match(data[i], data[i + 1], data[i + 2])) count++;
  }
  return count;
}

/** Bounding box of matching pixels in screenshot space (returns null if fewer than minPixels match). */
function matchingBounds(
  png: PNG,
  match: ColorMatch,
  minPixels = 400,
): { width: number; height: number; count: number } | null {
  const { width, height, data } = png;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      if (!match(data[i], data[i + 1], data[i + 2])) continue;
      count++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (count < minPixels || x1 < x0 || y1 < y0) return null;
  return { width: x1 - x0 + 1, height: y1 - y0 + 1, count };
}

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  test(
    `${id} hoists a lower overlay menu out of an overflow:hidden ancestor in light and dark modes`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const host = screen.getByTestId('clip-menu-host');
      const openBtn = screen.getByTestId('clip-menu-open');
      const result = screen.getByTestId('clip-menu-result');
      const themeToggle = screen.getByTestId('clip-theme-toggle');
      await expect(result).toHaveText('Clip ready');

      for (const mode of ['light', 'dark'] as const) {
        if (mode === 'dark') {
          await themeToggle.tap();
          await expect(themeToggle).toHaveText('Dark');
        }
        await openBtn.tap();

        const card = screen.getByTestId('clip-menu-card');
        const item = screen.getByTestId('clip-menu-item');
        const chip = screen.getByTestId('clip-upper-chip');
        await expect(chip).toBeVisible();
        await expect(item).toBeVisible();

        const hostBox = await host.boundingBox();
        const cardBox = await card.boundingBox();
        const itemBox = await item.boundingBox();
        expect(cardBox.height).toBeGreaterThanOrEqual(100);
        expect(cardBox.y).toBeGreaterThan(hostBox.y + hostBox.height);

        // Verify rendered pixels directly: the green menu card (#16a34a, 220x112 CSS px) must be
        // visibly painted unclipped AND the underlying light/dark page surface must be visible
        // (rejecting both 2px ancestor clipping and an opaque black Dialog covering the window).
        const png = PNG.sync.read(readFileSync(await app.screenshot(`${id}-clipped-overlay-menu-${mode}`)));
        const green = matchingBounds(png, IS_MENU_GREEN, 600);
        expect(green, `${mode}: expected unclipped green menu card pixels`).not.toBeNull();
        expect(
          green!.height,
          `${mode}: expected unclipped menu card height >= 48px in screenshot, got ${green!.height}`,
        ).toBeGreaterThanOrEqual(48);
        expect(
          green!.width,
          `${mode}: expected unclipped menu card width >= 100px in screenshot, got ${green!.width}`,
        ).toBeGreaterThanOrEqual(100);

        const surfacePixels = countMatchingPixels(png, mode === 'light' ? IS_LIGHT_SURFACE : IS_DARK_SLATE);
        expect(
          surfacePixels,
          `${mode}: expected visible ${mode} page surface behind overlay (not opaque black), got ${surfacePixels} px`,
        ).toBeGreaterThan(5000);

        // Tap the action button inside the lower overlay while the upper backdrop overlay is open.
        if (platform === 'ios') {
          await screen.tapAt({ x: itemBox.x + itemBox.width / 2, y: itemBox.y + itemBox.height / 2 });
        } else {
          await item.tap();
        }
        await expect(result).toHaveText('Clipped action picked');
        await expect(item).toHaveCount(0);
      }
    },
  );
}
