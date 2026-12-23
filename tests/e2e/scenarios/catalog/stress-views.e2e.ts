import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { isMobile } from '../../support/platform.ts';
import { gutter, stageBox, underLoad } from '../../support/stress-views.ts';

for (const renderer of ['octane', 'react']) {
  const id = renderer === 'react' ? 'stress-views-react' : 'stress-views';
  // Touches, drags and shockwaves at points of the stage are in platform/catalog/stress-views-touch.e2e.ts.
  test(
    renderer + ' settles in Touch and restarts Auto after changing the tile count',
    { tags: scenarioTags(id), timeout: 360000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const { top, bottom } = gutter(await stageBox(screen));
      // Read the count, FPS and writes in the same snapshot while the tiles move.
      const hud = screen.getByTestId(/^(title|fps|views-per-frame)$/);
      const writes = screen.getByTestId('views-per-frame');
      const scroll = platform !== 'web' && !(await screen.getByTestId('count-600').isVisible());

      for (const count of [600, 2400]) {
        if (scroll) {
          await screen.swipe({ from: bottom, to: top, duration: 450 });
          await atRest(screen.getByTestId('count-' + count));
        }
        await screen.getByTestId('count-' + count).tap();
        await screen.getByTestId('mode-auto').tap();
        await expect(screen.getByText('Speed 1.00x')).toBeVisible(underLoad);
        if (scroll) await screen.swipe({ from: top, to: bottom, duration: 450 });
        const title = count === 600 ? '600 native views' : '2,400 native views';
        await expect(hud).toHaveText([title, /^[1-9]\d*$/, '400'], underLoad);
        if (scroll) {
          await screen.swipe({ from: bottom, to: top, duration: 450 });
          await atRest(screen.getByTestId('mode-touch'));
        }
        await screen.getByTestId('mode-touch').tap(underLoad);
        await expect(screen.getByTestId('hint')).toHaveText(/^Drag to part the tiles/, underLoad);
        if (scroll) await screen.swipe({ from: top, to: bottom, duration: 450 });
        await expect(writes).toHaveText('0', underLoad);
      }
    },
  );
}
