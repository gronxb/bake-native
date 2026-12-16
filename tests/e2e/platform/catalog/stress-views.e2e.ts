import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';
import { underLoad } from '../../support/stress-views.ts';

for (const renderer of ['octane', 'react']) {
  const id = renderer === 'react' ? 'stress-views-react' : 'stress-views';
  test(
    renderer + ' opens with one baked tile group before filling the iOS stage',
    {
      tags: scenarioTags(id),
      ...only(
        ['ios'],
        'holds Hermes hydration to read the 100-view baked frame of the iOS host before it fills the stage',
      ),
      timeout: 90000,
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      // Hold the baked frame to catch a full synchronous mount without timing the device farm.
      await openScenario({ app, device, platform }, id, { holdHydration: true });
      const title = screen.getByTestId('title');
      await expect(title).toHaveText('100 native views');
      await expect(screen.getByTestId('stage')).toBeVisible();
      await openScenario({ app, device, platform }, id);
      await expect(title).toHaveText('2,400 native views');
      await expect(screen.getByTestId('views-per-frame')).toHaveText('0', underLoad);
    },
  );
}
