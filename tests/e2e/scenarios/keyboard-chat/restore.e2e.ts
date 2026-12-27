import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { expectKeyboardWindow, keyboardTop } from '../../support/keyboard/frame.ts';
import { isMobile, isWeb } from '../../support/platform.ts';

// A chat (tests/keyboard-chat): a KeyboardAwareScrollView with column-reverse. The keyboard takes room at its lower end, so
// the content goes up. A field at the lower edge is clear then, and one at the upper edge would leave the chat. Older
// messages come at the upper end while the keyboard is open. When it closes, `scrollTop` is what it was. It counts from
// the lower end, so the field stands where it stood.

const ROW = 48;
const GAP = 16; // bottomOffset
const WEB_KEYBOARD = 320;

async function setWebKeyboard({ browser }: Fixtures, height: number) {
  await browser!.evaluate((px: number) => {
    const vv = window.visualViewport!;
    if (px) Object.defineProperty(vv, 'height', { configurable: true, value: window.innerHeight - px });
    else Reflect.deleteProperty(vv, 'height');
    vv.dispatchEvent(new Event('resize'));
    return null;
  }, height);
}

for (const id of ['keyboard-chat', 'keyboard-chat-react'] as const) {
  test(
    `${id}: a reversed chat goes back to its place when the keyboard closes, also with older messages`,
    { tags: scenarioTags(id) },
    async ({ app, browser, device, platform, screen }: Fixtures) => {
      const fixtures = { app, browser, device, platform, screen };
      await openScenario(fixtures, id);
      const chat = screen.getByTestId('chat');
      const field = screen.getByRole('textbox', 'Reply');
      const first = screen.getByText('Message 1', { exact: true });
      const keyboard = screen.getByTestId('chat-keyboard');
      const lower = ({ y, height }: { y: number; height: number }) => y + height;
      const top = async () => (await field.boundingBox()).y;
      await expect(keyboard).toHaveText('Keyboard: hidden');

      // It starts at its last message, at the lower edge.
      await atRest(first);
      const box = await chat.boundingBox();
      const start = await first.boundingBox();
      expect(start.y, 'the last message is in the lowest row').toBeGreaterThanOrEqual(lower(box) - ROW - 1);
      expect(lower(start)).toBeLessThanOrEqual(lower(box) + 1);
      for (const [place, count] of [
        ['Low', 60],
        ['High', 65],
      ] as const) {
        await screen.getByRole('button', place).tap();
        const edge = (at: { y: number; height: number }) => (place === 'Low' ? lower(at) : at.y);
        await expect.poll(async () => edge(await field.boundingBox())).toBeCloseTo(edge(box), 0);
        await atRest(field);
        const origin = await top();

        await field.tap();
        if (isMobile(platform)) await expectKeyboardWindow(device!, `${place}: Reply tapped`);
        if (isWeb(platform)) await setWebKeyboard(fixtures, WEB_KEYBOARD);
        const soft = isMobile(platform) || isWeb(platform);
        await expect(keyboard).toHaveText(soft ? 'Keyboard: shown' : 'Keyboard: hidden');
        const inView = async () => {
          const [at, port] = [await field.boundingBox(), await chat.boundingBox()];
          let edge = lower(port);
          if (isMobile(platform)) edge = (await keyboardTop(device!)) - GAP;
          if (isWeb(platform)) edge = (await browser!.evaluate(() => window.innerHeight)) - WEB_KEYBOARD - GAP;
          return at.y >= port.y - 1 && lower(at) <= edge + 1;
        };
        await expect.poll(inView, { message: `${place}: the field is clear of the keyboard` }).toBe(true);

        await screen.getByRole('button', 'Older').tap();
        await expect(screen.getByTestId('chat-messages')).toHaveText(`Messages: ${count}`);
        await expect(keyboard).toHaveText(soft ? 'Keyboard: shown' : 'Keyboard: hidden');
        await expect.poll(inView, { message: `${place}: the field stays clear with older messages` }).toBe(true);

        await screen.getByRole('button', 'Dismiss').tap();
        if (isWeb(platform)) await setWebKeyboard(fixtures, 0);
        await expect(keyboard).toHaveText('Keyboard: hidden');
        await expect.poll(top, { message: `${place}: the field is back` }).toBeCloseTo(origin, 0);
      }
    },
  );
}
