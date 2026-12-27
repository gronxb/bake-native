import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isDesktop, isWeb } from '../../support/platform.ts';
import { expectTouchIn, type Point, touchLine } from '../../support/touch-point.ts';

// tests/nested-press: a row that is a button, with the button "Menu" in its middle. A finger presses by place
// here, because a screen reader of iOS and Android may take the row and its button for one element. That includes
// the long press: `longPress` of the row holds a place of the row beside its button on Android.

/** Prints the box of the inner button and the touch point, and fails when the touch would land beside the button. */
async function expectTouchOn(screen: Screen, platform: string, name: string, at: Point) {
  // iOS gives the row and its button as one element. There the tap at the same point shows what the point hits.
  if (platform === 'ios') return console.log(`${name}: one element with its row, touch at ${at.x}, ${at.y}`);
  const box = await screen.getByRole('button', new RegExp(`^${name}$`)).boundingBox();
  console.log(touchLine(name, box, at));
  expectTouchIn(name, box, at);
}

for (const id of ['nested-press', 'nested-press-react'] as const) {
  test(
    id + ' bubbles a positioned child’s pointer and click to its static row once',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const path = screen.getByTestId('path');
      await expect(path).toHaveText('Events -');
      const { x, y, width, height } = await screen.getByTestId('badges').boundingBox();
      // Down, Up, then a click on the Row. Child bubbles to Row and Stop consumes its own click.
      for (const [index, events] of ['DUR', 'DURDUCR', 'DURDUCRDUS'].entries()) {
        await screen.tapAt({ x: x + ((index + 0.5) * width) / 3, y: y + height / 2 });
        await expect(path).toHaveText('Events ' + events);
      }
    },
  );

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
      await expectTouchOn(screen, platform, 'Menu', middle);

      await screen.tapAt(edge);
      await expect(state, 'beside the inner button').toHaveText('row 1 menu 0 held 0 row held 0');
      await screen.tapAt(middle);
      await expect(state, 'the inner button stops its press').toHaveText('row 1 menu 1 held 0 row held 0');

      // A swipe from a point to the same point holds the finger or the button of the mouse down there.
      if (isWeb(platform)) await row.longPress({ duration: 1200 });
      else await screen.swipe({ from: middle, to: middle, duration: 1200 });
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

      const inTheMiddle = { 'row-of-off': 'Disabled button', 'off-row': 'Button in it', off: 'Off' };
      for (const [testId, name] of Object.entries(inTheMiddle)) {
        const at = await middle(testId);
        await expectTouchOn(screen, platform, name, at);
        await screen.tapAt(at);
        await expect(state, testId + ' takes the tap').toHaveText('pressed 0 at rest');
        // Held long enough for a long press. The browser's longPress waits until its element is enabled.
        if (isWeb(platform)) {
          await browser.mouse.move(at.x, at.y);
          await browser.mouse.down();
          await new Promise((held) => setTimeout(held, 1200));
          await browser.mouse.up();
        } else await screen.swipe({ from: at, to: at, duration: 1200 });
        await expect(state, testId + ' takes the long press').toHaveText('pressed 0 at rest');
      }
      // A share of the row, because a box is in pixels of the device on Android.
      const { x, y, width, height } = await screen.getByTestId('row-of-off').boundingBox();
      const beside = { x: x + width / 8, y: y + height / 2 };
      await screen.tapAt(beside);
      await expect(state, 'beside the disabled button').toHaveText('pressed 1 at rest');

      const from = await middle('off');
      if (isWeb(platform)) {
        await browser.mouse.move(from.x, from.y);
        await browser.mouse.wheel(0, 100);
      }
      // A pointer pans with the wheel, over the middle of the list: the disabled row.
      else if (isDesktop(platform)) await screen.getByTestId('list').swipe({ direction: 'down' });
      else await screen.swipe({ from, to: { ...from, y: beside.y - 20 }, duration: 450 });
      await expect(state, 'the list scrolls from a disabled button').toHaveText('pressed 1 scrolled');
      await expect(screen.getByTestId('off')).toBeDisabled();
    },
  );
}
