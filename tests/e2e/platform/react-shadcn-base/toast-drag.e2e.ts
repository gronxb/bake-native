import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { only } from '../../support/platform.ts';

// A drag scrolls the page wherever it starts, also on a `position: fixed` box that does not scroll
// itself, as in Chromium. Both starts are well above the bottom edge, where iOS waits for its own
// home gesture, so a page that stays put is the fault of the page or of the toast.
const wait = { timeout: 30000 };
const starts = [
  { on: 'the page', text: 'Quality 80%' },
  { on: 'the toast', text: 'Brief saved' },
] as const;

for (const start of starts) {
  test(
    `Studio kit: a drag that starts on ${start.on} scrolls the page under the open toast`,
    {
      tags: scenarioTags('react-shadcn-base'),
      timeout: 120000,
      ...only(['ios', 'android'], 'a finger scrolls the page by a drag; a mouse drag does not scroll'),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'react-shadcn-base');
      await screen.getByRole('button', 'Studio kit').tap();
      // The open field and the line that a save adds leave the page room to scroll down.
      const access = screen.getByRole('button', 'Access code');
      if (!(await access.isVisible())) {
        await screen.swipe({ direction: 'down' });
        await expect(access).toBeVisible(wait);
        await atRest(access);
      }
      await access.tap();
      const save = screen.getByRole('button', 'Save brief');
      await expect(save).toBeVisible(wait);
      const before = (await atRest(save))!;

      await save.tap();
      const toast = screen.getByText('Brief saved');
      await expect(toast).toBeVisible();
      const box = (await screen.getByText(start.text).boundingBox())!;
      const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await screen.swipe({ from, to: { ...from, y: from.y - before.width / 3 }, duration: 350 });
      expect(await toast.isVisible(), 'the toast is still open after the drag').toBe(true);

      const after = (await atRest(save))!;
      expect(before.y - after.y, `the page scrolled (drag from y ${from.y})`).toBeGreaterThan(20);
    },
  );
}
