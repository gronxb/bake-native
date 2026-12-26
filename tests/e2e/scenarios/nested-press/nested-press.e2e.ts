import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isDesktop, isWeb } from '../../support/platform.ts';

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

  test(
    id + ' reaches the field in a row that is no button, and a press on the row still counts',
    { tags: [...scenarioTags(id), 'a11y'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const field = screen.getByRole('textbox', 'Display name');
      await expect(field).toBeVisible();
      await expect(screen.getByRole('button', /^Name/), 'the row is no button').toHaveCount(0);
      const { x, y, width, height } = await screen.getByTestId('name-row').boundingBox();
      await screen.tapAt({ x: x + width / 2 - 20, y: y + height / 2 });
      await expect(screen.getByTestId('off-state'), 'the row takes the press').toHaveText('pressed 1 at rest');
    },
  );

  test(
    id + ' takes a press on a disabled button, and scrolls from it',
    { tags: [...scenarioTags(id), 'a11y'] },
    async ({ app, browser, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const state = screen.getByTestId('off-state');
      const middle = async (testId: string) => {
        const { x, y, width, height } = await screen.getByTestId(testId).boundingBox();
        return { x: x + width / 2, y: y + height / 2 };
      };
      await expect(screen.getByTestId('off')).toBeDisabled();
      await expect(screen.getByTestId('off-row')).toBeDisabled();
      await expect(screen.getByTestId('row-of-off')).toBeEnabled();

      for (const testId of ['row-of-off', 'off-row', 'off']) {
        const at = await middle(testId);
        await screen.tapAt(at);
        // Held long enough for a long press. The browser's longPress waits until its element is enabled.
        if (isWeb(platform)) {
          await browser.mouse.move(at.x, at.y);
          await browser.mouse.down();
          await new Promise((held) => setTimeout(held, 1200));
          await browser.mouse.up();
        } else if (isDesktop(platform)) await screen.swipe({ from: at, to: at, duration: 1200 });
        else await screen.getByTestId(testId).longPress({ duration: 1200 });
        await expect(state, testId + ' presses nothing').toHaveText('pressed 0 at rest');
      }
      const { x, y } = await middle('row-of-off');
      await screen.tapAt({ x: x - 100, y });
      await expect(state, 'beside the disabled button').toHaveText('pressed 1 at rest');

      const from = await middle('off');
      if (isWeb(platform)) {
        await browser.mouse.move(from.x, from.y);
        await browser.mouse.wheel(0, 100);
      }
      // A pointer pans with the wheel, over the middle of the list: the disabled row.
      else if (isDesktop(platform)) await screen.getByTestId('list').swipe({ direction: 'down' });
      else await screen.swipe({ from, to: { ...from, y: y - 20 }, duration: 450 });
      await expect(state, 'the list scrolls from a disabled button').toHaveText('pressed 1 scrolled');
      await expect(screen.getByTestId('off')).toBeDisabled();
    },
  );
}
