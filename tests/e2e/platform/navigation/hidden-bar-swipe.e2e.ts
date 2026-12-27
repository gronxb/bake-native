import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// The sketch of the Native screen stack example (examples/brownfield-embed/stack) has a hidden `<Header>`.
// UIKit refuses its own swipe back while the navigation bar is hidden, so such a screen had no way back but its button.
// The gesture runs from the left edge of the screen at mid height, where the page is empty until its colors show.
for (const over of ['the page', 'a strip that scrolls sideways'] as const) {
  test(
    `the edge swipe over ${over} leaves a screen whose bar is hidden`,
    {
      tags: scenarioTags('screen-stack'),
      timeout: 120000,
      ...only(['ios'], 'only UIKit ties its swipe back to the navigation bar'),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'screen-stack');
      await screen.getByText('Notes', { exact: true }).tap();
      const open = screen.getByText('Open the sketch', { exact: true });
      const sketch = screen.getByText('Sketch without a bar', { exact: true });
      const middle = (await device!.viewport()).height / 2;

      // Twice: UIKit used to freeze after a swipe that it did not finish.
      for (const closed of [1, 2]) {
        await open.tap();
        await expect(sketch).toBeVisible();
        await expect(screen.getByRole('navigation'), 'no bar').toHaveCount(0);
        if (over === 'the page') {
          const last = (await screen.getByText('Close sketch', { exact: true }).boundingBox())!;
          expect(last.y + last.height, 'the page is empty at mid height').toBeLessThan(middle);
        } else {
          await screen.getByText('Show the colors', { exact: true }).tap();
          const strip = (await screen.getByTestId('colors').boundingBox())!;
          expect(strip.y, 'the strip is at mid height').toBeLessThan(middle);
          expect(strip.y + strip.height, 'the strip is at mid height').toBeGreaterThan(middle);
        }
        // UIKit takes the page below off the screen when the push is over.
        await expect(open, 'the page is at rest').toBeHidden();
        await device!.unstable_raw.client.interactions.gesture({ kind: 'swipe', preset: 'right-edge' });
        await expect(screen.getByText(`Notes closed ${closed}`, { exact: true }), 'the swipe works').toBeVisible();
        await expect(sketch).toBeHidden();
      }
    },
  );
}
