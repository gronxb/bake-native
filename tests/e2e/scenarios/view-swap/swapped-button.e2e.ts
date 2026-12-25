import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { drawnColors } from '../../support/drawn-colors.ts';
import { VIEWPORT } from '../../support/viewport.ts';

// tests/view-swap: a view that an update puts in is on the screen, not only in the tree. Android once kept
// the old picture of the row: the new button had its place and took taps, and nobody could see it.
const COLORS = { Stop: '#dc2626', Send: '#2563eb' };

for (const id of ['view-swap', 'view-swap-react'] as const) {
  test(
    `${id}: a button that replaces another one is painted`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const viewportWidth = device ? (await device.viewport()).width : VIEWPORT.width;
      const shown = async (name: keyof typeof COLORS) => {
        const box = await atRest(screen.getByRole('button', name));
        // The middle of the button: the ground around its rounded square is the page's.
        const middle = {
          x: box.x + box.width / 4,
          y: box.y + box.height / 4,
          width: box.width / 2,
          height: box.height / 2,
        };
        const png = PNG.sync.read(readFileSync(await app.screenshot(`${id}-${name}`)));
        return drawnColors(png, middle, viewportWidth).background;
      };
      await expect.poll(() => shown('Stop')).toBe(COLORS.Stop);
      for (const name of ['Send', 'Stop'] as const) {
        await screen.getByRole('button', 'Swap').tap();
        await expect.poll(() => shown(name), { message: `the pixels of ${name}` }).toBe(COLORS[name]);
      }
    },
  );
}
