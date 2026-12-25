import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isDesktop } from '../../support/platform.ts';

// tests/nested-press: a row that is a button, with the button "Menu" in its middle. A finger presses by place
// here, because a screen reader of iOS and Android may take the row and its button for one element.

for (const id of ['nested-press', 'nested-press-react'] as const) {
  test(
    id + ' keeps a press on the inner button from the row',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const state = screen.getByTestId('state');
      const row = screen.getByTestId('row');
      const { x, y, width, height } = await row.boundingBox();
      const middle = { x: x + width / 2, y: y + height / 2 };
      const edge = { x: x + 20, y: middle.y };

      await screen.tapAt(edge);
      await expect(state, 'beside the inner button').toHaveText('row 1 menu 0 held 0 row held 0');
      await screen.tapAt(middle);
      await expect(state, 'the inner button stops its press').toHaveText('row 1 menu 1 held 0 row held 0');

      // A desktop engine drives a mouse and has no longPress: a swipe on one point holds its button down.
      if (isDesktop(platform)) await screen.swipe({ from: middle, to: middle, duration: 1200 });
      else await row.longPress({ duration: 1200 });
      await expect(state, 'the inner button stops its long press, and no press follows').toHaveText(
        'row 1 menu 1 held 1 row held 0',
      );

      await screen.tapAt(edge);
      await expect(state, 'the next press is one again').toHaveText('row 2 menu 1 held 1 row held 0');
      await screen.tapAt(middle);
      await expect(state).toHaveText('row 2 menu 2 held 1 row held 0');
    },
  );
}
