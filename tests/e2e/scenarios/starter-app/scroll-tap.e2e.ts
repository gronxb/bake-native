import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isWeb } from '../../support/platform.ts';

// A tap after the page scrolled (examples/app, its Controls demo, which is taller than the
// screen: "Rate this demo" starts below the fold). The core reports rects at scroll 0 and a host
// or an engine moves them by the page's and the containers' scroll offsets, so the tap lands
// where the node is on screen.

test(
  'a tap lands on a button after the page scrolled to it',
  { tags: scenarioTags('starter-app') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'starter-app');
    await screen.getByRole('button', 'Controls').tap();
    const rate = screen.getByRole('button', 'Rate this demo');
    if (!isWeb(platform)) {
      // A phone's tree leaves out a node below the fold, and a desktop window reads it as hidden,
      // which no role query matches: swipes or the window's scroll bring it on screen.
      await screen.scrollUntilVisible(rate, { direction: 'down' });
      await expect(rate).toBeVisible();
    } else {
      await expect(rate).toHaveCount(1);
      const before = await rate.boundingBox();
      await rate.scrollIntoView();
      const after = await rate.boundingBox();
      // The page really scrolled (the node moved up on screen).
      expect(after.y).toBeLessThan(before.y - 100);
    }
    await rate.tap();
    const done = screen.getByRole('button', 'Done');
    await expect(done).toBeVisible();
    await done.tap();
    await expect(done).toBeHidden();
  },
);
