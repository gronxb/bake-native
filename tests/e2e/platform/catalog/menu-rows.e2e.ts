import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// A row of a recycled List inside a SwiftUI ContextMenu (examples/ui, MenuRows): a tap keeps its own
// meaning, a long press opens the menu of that row, and a sideways swipe is neither, also when it is slow.
// The line above the list counts what the app heard, so an event too many fails the next check.
// Every path is shorter than 256 points, the longest that agent-device sends as one finger.
for (const id of ['universal-ui', 'universal-ui-react'] as const) {
  test(
    `${id}: a row with a context menu keeps its tap and its swipe, also in a cell that is used again`,
    {
      tags: scenarioTags(id),
      ...only(['ios'], 'the menu is SwiftUI, which draws on iOS only'),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByRole('tab', 'About').tap();
      const open = screen.getByRole('button', 'Rows with a menu');
      for (let i = 0; i < 6 && !(await open.isVisible()); i++) await screen.swipe({ direction: 'down' });
      await open.tap();
      await expect(screen.getByText('0: nothing', { exact: true })).toBeVisible();

      const list = await screen.getByTestId('menu-rows').boundingBox();
      let count = 0;
      const heard = (what: string) => expect(screen.getByText(`${++count}: ${what}`, { exact: true })).toBeVisible();
      const row = (chat: string) => screen.getByRole('button', chat);
      const menu = (chat: string) => screen.getByText('Mute ' + chat, { exact: true });

      const check = async (chat: string) => {
        await row(chat).tap();
        await heard('opened ' + chat);

        // 180 points in 1.8 seconds: the finger is down more than three times as long as a long press takes.
        const box = await row(chat).boundingBox();
        const from = { x: list.x + 60, y: box.y + box.height / 2 };
        await screen.swipe({ from, to: { ...from, x: from.x + 180 }, duration: 1800 });
        await heard('swiped ' + chat);
        await expect(menu(chat)).toBeHidden();

        await row(chat).longPress({ duration: 1200 });
        await expect(menu(chat)).toBeVisible();
        await menu(chat).tap();
        await heard('muted ' + chat);
        await expect(menu(chat)).toBeHidden();
      };
      await check('Chat 3');

      // Ten slots were made for the first rows, so row 31 is in a cell that had another row.
      const x = list.x + list.width / 2;
      const isInside = async (chat: string) => {
        if (!(await row(chat).isVisible())) return false;
        const box = await row(chat).boundingBox();
        return box.y >= list.y && box.y + box.height <= list.y + list.height;
      };
      for (let i = 0; i < 20 && !(await isInside('Chat 31')); i++) {
        await screen.swipe({ from: { x, y: list.y + 300 }, to: { x, y: list.y + 120 }, duration: 500 });
      }
      expect(await isInside('Chat 31'), 'SETUP: row 31 is on the screen').toBe(true);
      await check('Chat 31');
    },
  );
}
