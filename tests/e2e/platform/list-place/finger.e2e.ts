import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { cssScale } from '../../support/css-box.ts';
import { only } from '../../support/platform.ts';

// Issue 1170: rows come above the screen while a finger moves the List, and while the List coasts after it.
// The app reports how far the reader went, how far of it after the rows came, and the largest step back. Each
// place comes from one scroll event: its offset, and the height of the content that belongs to that offset.
const FINGER = only(['ios', 'android'], 'drags and flings a List with a finger, which desktops do not have');

for (const id of ['list-place', 'list-place-react'] as const) {
  for (const [how, distance, duration] of [
    ['drag', 160, 900],
    ['fling', 100, 100],
  ] as const) {
    test(
      `${id} goes on with a ${how} when rows come above`,
      { tags: scenarioTags(id), ...FINGER },
      async ({ app, device, platform, screen }: Fixtures) => {
        await openScenario({ app, device, platform }, id);
        const scale = await cssScale(platform, device);
        await screen.getByRole('button', 'Row 8').tap();
        await screen.getByRole('button', `Add on ${how}`).tap();
        await expect(screen.getByTestId('seen')).toHaveText('Armed at 400');
        const edge = await screen.getByTestId('feed-edge').boundingBox();
        const x = edge.x + edge.width / 2;
        const bottom = edge.y + edge.height + 220 * scale;
        await screen.swipe({ from: { x, y: bottom }, to: { x, y: bottom - distance * scale }, duration });
        await expect(screen.getByTestId('more')).toHaveText('More 2');
        await expect(screen.getByTestId('seen')).toHaveText(/^Went \d+, on \d+, back \d+$/);
        const text = await screen.getByTestId('seen').textContent();
        const [went, on, back] = text!.match(/-?\d+/g)!.map(Number);
        expect(back, text!).toBeLessThanOrEqual(1);
        if (how === 'drag') {
          // The finger goes 160. A part of it starts the scroll, and the last part comes after the rows.
          expect(on, text!).toBeGreaterThan(60);
          expect(went, text!).toBeGreaterThan(110);
        } else {
          expect(on, text!).toBeGreaterThan(30);
          expect(went, `${text}: further than the finger`).toBeGreaterThan(130);
        }
      },
    );
  }

  test(
    `${id} ends a fling when the app scrolls to a row`,
    { tags: scenarioTags(id), ...FINGER },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const scale = await cssScale(platform, device);
      await screen.getByRole('button', 'Row 8').tap();
      await screen.getByRole('button', 'Row 2 on fling').tap();
      await expect(screen.getByTestId('seen')).toHaveText('Armed at 400');
      const edge = await screen.getByTestId('feed-edge').boundingBox();
      const x = edge.x + edge.width / 2;
      const bottom = edge.y + edge.height + 220 * scale;
      await screen.swipe({ from: { x, y: bottom }, to: { x, y: bottom - 100 * scale }, duration: 100 });
      await expect(screen.getByTestId('seen')).toHaveText(/^Called at \d+, rests at \d+$/);
      const text = await screen.getByTestId('seen').textContent();
      const [called, rests] = text!.match(/\d+/g)!.map(Number);
      expect(called, `${text}: the feed was on its way down`).toBeGreaterThan(430);
      expect(rests, `${text}: row 2 is at 100`).toBe(100);
    },
  );
}
