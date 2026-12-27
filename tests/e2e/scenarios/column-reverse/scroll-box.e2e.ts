import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { isDesktop, isMobile, isWeb } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

// A box with column-reverse (tests/scroll, at the end of the page): 240 px of lines in 120 px. It shows its first line at
// its lower end, a finger or the wheel reaches the last one above, and `scrollTop` goes from 0 to -120 on the way (CSSOM
// View §6).

const END = 'chat scrollTop -120';

for (const [renderer, scenario] of [
  ['octane', 'scroll'],
  ['react', 'scroll-react'],
] as const) {
  test(
    `${renderer} a reversed box starts at its first line and scrolls up to its last one`,
    { tags: scenarioTags(scenario) },
    async ({ app, browser, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, scenario);
      await expect(screen.getByText('Inner scroll').first()).toBeVisible();
      const status = screen.getByTestId('chat-status');
      if (isWeb(platform)) await status.scrollIntoView();
      else await scrollPageUntilVisible(screen, isMobile(platform), status);
      await atRest(status);
      await expect(screen.getByText('chat scrollTop 0', { exact: true })).toBeVisible();
      const chat = screen.getByTestId('chat');
      const box = await chat.boundingBox();
      const first = await screen.getByText('Line 1', { exact: true }).boundingBox();
      // The first line is the lower one of the two that show, and starts 80 of 120 px from the lower end.
      expect(first.y, 'the first line is in the lower part').toBeGreaterThan(box.y + box.height / 4);
      expect(first.y + first.height).toBeLessThanOrEqual(box.y + box.height + 1);

      const x = box.x + box.width / 2;
      for (let i = 0; i < 4 && !(await screen.getByText(END, { exact: true }).isVisible()); i++) {
        if (isWeb(platform)) {
          await browser.mouse.move(x, box.y + box.height / 2);
          await browser.mouse.wheel(0, -200);
        } else if (isDesktop(platform)) await chat.swipe({ direction: 'up' });
        else {
          const [from, to] = [box.y + box.height * 0.15, box.y + box.height * 0.85];
          await screen.swipe({ from: { x, y: from }, to: { x, y: to }, duration: 450 });
        }
        await atRest(status);
      }
      await expect(screen.getByText(END, { exact: true })).toBeVisible();
      const now = await chat.boundingBox();
      const last = await screen.getByText('Line 3', { exact: true }).boundingBox();
      expect(last.y).toBeGreaterThanOrEqual(now.y - 1);
      expect(last.y + last.height).toBeLessThan(now.y + (now.height * 3) / 4);
    },
  );
}
