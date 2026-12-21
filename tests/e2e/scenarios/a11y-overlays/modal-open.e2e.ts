import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

function rgb(png: PNG, x: number, y: number) {
  const i = 4 * (Math.floor(y) * png.width + Math.floor(x));
  return [...png.data.subarray(i, i + 3)];
}

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  test(
    id + ' paints the scrim and focused card together in the first capture after opening',
    { tags: [...scenarioTags(id), 'parity'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByTestId('stack-open').tap();
      // Capture before any visibility wait or geometry query. Read the same pixels later
      // in the display's own color space, including the green :focus fill XCTest omits.
      const first = PNG.sync.read(readFileSync(await app.screenshot('modal-opening')));
      await expect(screen.getByTestId('stack-next')).toBeVisible();
      const settled = PNG.sync.read(readFileSync(await app.screenshot('modal-open')));
      // Read the focused stripe in screenshot coordinates. Desktop window chrome
      // can offset the accessibility bounds from the pixels.
      const x = settled.width * 0.55;
      const stripe = [];
      for (let y = Math.floor(settled.height / 4); y < settled.height / 2; y++) {
        const [r, g, b] = rgb(settled, x, y);
        if (g - r > 90 && g - b > 60) stripe.push(y);
      }
      expect(stripe.length).toBeGreaterThan(8);
      for (const y of stripe) expect(rgb(first, x, y)).toEqual(rgb(settled, x, y));
      const blue = rgb(settled, settled.width * 0.08, settled.height / 2);
      expect(blue[2]).toBeGreaterThan(blue[1]);
      expect(blue[1]).toBeGreaterThan(blue[0]);
      for (const side of [0.08, 0.92]) {
        expect(rgb(first, first.width * side, first.height / 2)).toEqual(blue);
      }
    },
  );

  test(
    id + ' a scrim tap over Details neither focuses nor activates the disclosure behind it',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const behind = await screen.getByRole('button', 'Details').boundingBox();
      const point = { x: behind.x + behind.width / 2, y: behind.y + behind.height / 2 };
      const open = screen.getByTestId('stack-open');
      await open.tap();
      const count = screen.getByTestId('stack-count');
      await expect(count).toHaveText('Outside 0');
      await screen.tapAt(point);
      await expect(count).toHaveText('Outside 1');
      // The pass-through layer covers the close button's frame in XCTest.
      const close = await screen.getByTestId('stack-close').boundingBox();
      await screen.tapAt({ x: close.x + close.width / 2, y: close.y + close.height / 2 });
      await expect(count).toHaveCount(0);
      await expect(open).toBeVisible();
      await expect(screen.getByTestId('focus-line')).toHaveText('focus: none');
      const panel = screen.getByText('Keyboard and overlay details');
      await expect(panel).toHaveCount(0);
      // The very same point activates the disclosure once the modal is gone.
      await screen.tapAt(point);
      await expect(panel).toBeVisible();
    },
  );
}
