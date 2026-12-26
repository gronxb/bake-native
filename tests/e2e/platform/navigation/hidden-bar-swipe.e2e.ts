import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// The sketch of the Native screen stack example (examples/brownfield-embed/stack) has a hidden `<Header>`.
// UIKit refuses its own swipe back while the navigation bar is hidden, so such a screen had no way back but its button.
// The gesture runs at mid height, over a strip that scrolls sideways: the edge wins there, as it does with a bar.
test(
  'the edge swipe leaves a screen whose bar is hidden',
  {
    tags: scenarioTags('screen-stack'),
    timeout: 120000,
    ...only(['ios'], 'only UIKit ties its swipe back to the navigation bar'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    const swipe = () => device!.unstable_raw.client.interactions.gesture({ kind: 'swipe', preset: 'right-edge' });
    await openScenario({ app, device, platform }, 'screen-stack');
    await screen.getByText('Notes', { exact: true }).tap();
    const open = screen.getByText('Open the sketch', { exact: true });
    const sketch = screen.getByText('Sketch without a bar', { exact: true });

    // Twice: UIKit used to freeze after a swipe that it did not finish.
    for (const closed of [1, 2]) {
      await open.tap();
      await expect(sketch).toBeVisible();
      await expect(screen.getByRole('navigation'), 'no bar').toHaveCount(0);
      await swipe();
      await expect(screen.getByText(`Notes closed ${closed}`, { exact: true }), 'the swipe works').toBeVisible();
      await expect(sketch).toBeHidden();
    }
  },
);
