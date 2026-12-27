import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  test(
    `${id} does not fade an overlay with the parent it is in`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByTestId('fade-open').tap();
      const card = screen.getByTestId('fade-card');
      const same = screen.getByTestId('fade-same');
      await expect(card).toBeVisible();
      await expect(same).toBeVisible();
      const left = await card.boundingBox();
      const right = await same.boundingBox();
      const png = PNG.sync.read(readFileSync(await app.screenshot(`${id}-faded-parent`)));
      // The cards have the same space beside them on both sides of the screen.
      const scale = png.width / (left.x + right.x + right.width);
      // Below the text, in one capture: the colors do not depend on the display.
      const color = ({ x, y, width, height }: typeof left) => {
        const at = Math.floor((x + width / 2) * scale) + png.width * Math.floor((y + height * 0.8) * scale);
        return [...png.data.subarray(4 * at, 4 * at + 3)];
      };
      const [r, g, b] = color(right);
      expect(b).toBeGreaterThan(g);
      expect(g).toBeGreaterThan(r);
      expect(color(left)).toEqual([r, g, b]);
    },
  );
}
