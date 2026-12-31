import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { cssScale } from '../../support/css-box.ts';
import { expectKeyboardWindow, keyboardTop } from '../../support/keyboard/frame.ts';
import { isMobile } from '../../support/platform.ts';
import { VIEWPORT } from '../../support/viewport.ts';

/** CSS px. Boxes are rounded to whole device pixels. */
const ROUNDING = 2;
/** CSS px. The tallest system bar a phone keeps below the page: Android's three buttons. */
const SYSTEM_BAR = 48;

const MESSAGE = 'Is the composer at the bottom?';

// The bar with the composer ends where the page ends, however few messages there are. With the soft
// keyboard open it ends where the keyboard begins. It never pushes the header or the message away.
for (const id of ['streaming-chat', 'streaming-chat-octane'] as const) {
  test(
    `${id} keeps the composer at the bottom of the page and on top of the keyboard`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const header = screen.getByTestId('topbar');
      const bar = screen.getByTestId('composer-bar');
      await expect(header).toBeVisible();
      const scale = await cssScale(platform, device);
      const top = await atRest(header);

      const expectAtPageBottom = async (when: string) => {
        const box = await atRest(bar);
        const end = box.y + box.height;
        // The suite fixes the size of the web page and of the desktop window; the device decides its own.
        const page = isMobile(platform) ? (await device!.viewport()).height : top.y + VIEWPORT.height * scale;
        const below = isMobile(platform) ? SYSTEM_BAR : ROUNDING;
        expect((page - end) / scale, `${when}: CSS px between the composer and the end of the page`).toBeLessThanOrEqual(
          below,
        );
        expect((end - page) / scale, `${when}: CSS px of the composer below the page`).toBeLessThanOrEqual(ROUNDING);
      };
      await expectAtPageBottom('one message');

      const composer = screen.getByTestId('composer');
      if (isMobile(platform)) {
        await composer.tap();
        await expectKeyboardWindow(device!, 'composer tapped');
        const box = await atRest(bar, 8000, 4);
        const gap = ((await keyboardTop(device!)) - box.y - box.height) / scale;
        expect(Math.abs(gap), 'CSS px between the composer and the keyboard').toBeLessThanOrEqual(ROUNDING);
      }

      await composer.fill(MESSAGE);
      await screen.getByTestId('send-btn').tap();
      const sent = screen.getByText(MESSAGE, { exact: true });
      await expect(sent).toBeVisible();
      const message = await atRest(sent);
      const barNow = await atRest(bar);
      const headerNow = await atRest(header);
      expect(message.y, 'the message starts below the header').toBeGreaterThanOrEqual(headerNow.y + headerNow.height);
      expect(message.y + message.height, 'the message ends above the composer').toBeLessThanOrEqual(barNow.y);
      expect(Math.abs(headerNow.y - top.y) / scale, 'CSS px the header moved').toBeLessThanOrEqual(ROUNDING);
      if (!isMobile(platform)) await expectAtPageBottom('three messages');
    },
  );
}
