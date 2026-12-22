import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

function pixel(png: PNG, x: number, y: number) {
  const cx = Math.max(0, Math.min(png.width - 1, Math.floor(x)));
  const cy = Math.max(0, Math.min(png.height - 1, Math.floor(y)));
  const i = 4 * (cy * png.width + cx);
  return [...png.data.slice(i, i + 3)];
}

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  test(
    `${id} hoists a lower overlay menu out of an overflow:hidden ancestor under a second backdrop overlay`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const host = screen.getByTestId('clip-menu-host');
      const openBtn = screen.getByTestId('clip-menu-open');
      const result = screen.getByTestId('clip-menu-result');
      await expect(result).toHaveText('Clip ready');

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

      // Verify the lower menu card is actually painted green below the clipping container
      // (not clipped to 2px inside .clip-menu-host).
      const png = PNG.sync.read(readFileSync(await app.screenshot(`${id}-clipped-overlay-menu`)));
      const scale = platform === 'ios' ? Math.round(png.width / (cardBox.x * 2 + cardBox.width > 300 ? 390 : 390)) : 1;
      // On high-DPI screens, derive scale from the ratio of screenshot height/width or probe
      // the card's bottom-right green margin strip in logical coords scaled by DPR.
      const dpr =
        platform === 'web'
          ? 1
          : platform === 'macos' || platform === 'windows'
            ? png.width >= 1200
              ? 2
              : 1
            : Math.max(
                1,
                Math.round(
                  png.width /
                    Math.max(320, chip ? (await chip.boundingBox()).x + (await chip.boundingBox()).width + 16 : 390),
                ),
              );
      void scale;
      const [r, g, b] = pixel(png, (cardBox.x + cardBox.width - 12) * dpr, (cardBox.y + cardBox.height - 6) * dpr);
      expect(g - r, `expected green unclipped menu card at bottom edge, got rgb(${r},${g},${b})`).toBeGreaterThan(40);
      expect(g - b, `expected green unclipped menu card at bottom edge, got rgb(${r},${g},${b})`).toBeGreaterThan(30);

      // Tap the action button inside the lower overlay while the upper backdrop overlay is open.
      if (platform === 'ios') {
        await screen.tapAt({ x: itemBox.x + itemBox.width / 2, y: itemBox.y + itemBox.height / 2 });
      } else {
        await item.tap();
      }
      await expect(result).toHaveText('Clipped action picked');
      await expect(item).toHaveCount(0);
    },
  );
}
