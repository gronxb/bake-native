// SCRATCH, never merge: pictures of the card lists at the start, and after about three screens down and one up.
import { test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { cssScale } from '../../support/css-box.ts';

test(
  'pictures of cards that reach over their rows',
  { tags: scenarioTags('coin-list-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'coin-list-react');
    const scale = await cssScale(platform, device);
    await screen.getByText('Card 0').first().waitFor();
    await app.screenshot('cards-start');
    for (const name of ['flush', 'gap']) {
      const edge = await screen.getByTestId(name + '-edge').boundingBox();
      const x = edge!.x + edge!.width / 3;
      const top = edge!.y + edge!.height;
      const [high, low] = [top + 30 * scale, top + 270 * scale];
      for (let i = 0; i < 4; i++) {
        await screen.swipe({ from: { x, y: low }, to: { x, y: high }, duration: 900 });
      }
      await app.screenshot(name + '-down');
      await screen.swipe({ from: { x, y: high }, to: { x, y: low }, duration: 900 });
      await app.screenshot(name + '-up');
    }
  },
);
