import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { expectKeyboardWindow } from '../../support/keyboard/frame.ts';
import { isDesktop, isMobile, isWeb } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

async function setOverlap({ browser }: Fixtures, overlap: number) {
  await browser!.evaluate((px: number) => {
    const vv = window.visualViewport!;
    if (px) Object.defineProperty(vv, 'height', { configurable: true, value: window.innerHeight - px });
    else Reflect.deleteProperty(vv, 'height');
    vv.dispatchEvent(new Event('resize'));
  }, overlap);
}

for (const id of ['keyboard', 'keyboard-react'] as const) {
  test(
    `${id} keeps the focused field clear and restores the form without shifting the header`,
    { tags: [...scenarioTags(id), 'a11y'] },
    async ({ app, browser, device, screen, platform }: Fixtures) => {
      const fixtures = { app, browser, device, screen, platform };
      await openScenario(fixtures, id);
      const header = screen.getByTestId('keyboard-header');
      const field = screen.getByRole('textbox', 'City');
      const toolbar = screen.getByTestId('keyboard-toolbar');
      await expect(screen.getByTestId('kb-status')).toHaveText('Keyboard: hidden');
      if (isMobile(platform)) await scrollPageUntilVisible(screen, true, field);
      await atRest(field);
      const top = async () => (await field.boundingBox()).y;
      const origin = await top();
      const headerY = (await header.boundingBox()).y;
      await field.tap();
      await expect(screen.getByTestId('kb-focused')).toHaveText('Focused: city');
      if (isMobile(platform)) await expectKeyboardWindow(device!, 'City tapped');
      if (isWeb(platform)) await setOverlap(fixtures, 260);
      const soft = !isDesktop(platform);
      await expect(toolbar).toHaveCount(soft ? 1 : 0);
      if (isWeb(platform)) {
        const height = await browser!.evaluate(() => window.innerHeight);
        await expect
          .poll(async () => {
            const bar = await toolbar.boundingBox();
            return height - bar.y - bar.height;
          })
          .toBeCloseTo(260, 0);
      }
      await expect
        .poll(async () => {
          const box = await field.boundingBox();
          const form = await screen.getByTestId('form-scroll').boundingBox();
          const edge = soft ? (await toolbar.boundingBox()).y : form.y + form.height;
          return box.y >= form.y && box.y + box.height <= edge;
        })
        .toBe(true);
      expect((await header.boundingBox()).y).toBeCloseTo(headerY, 0);
      if (soft) await screen.getByRole('button', 'Done').tap();
      else await screen.getByTestId('dismiss').tap();
      if (isWeb(platform)) await setOverlap(fixtures, 0);
      await expect(screen.getByTestId('kb-status')).toHaveText('Keyboard: hidden');
      await expect(toolbar).toHaveCount(0);
      await expect.poll(top).toBeCloseTo(origin, 0);
    },
  );
}
