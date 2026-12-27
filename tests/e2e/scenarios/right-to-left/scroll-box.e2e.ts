import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { isDesktop, isMobile, isWeb } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

// A right-to-left strip (tests/scroll, at the end of the page): 480 px of cards in 240 px. It shows its first card at its
// right end, a finger or the wheel reaches the last one, and `scrollLeft` goes from 0 to -240 on the way (CSSOM View §6).

const END = 'mirror scrollLeft -240';

for (const [renderer, scenario] of [
  ['octane', 'scroll'],
  ['react', 'scroll-react'],
] as const) {
  test(
    `${renderer} a right-to-left strip starts at its first card and scrolls to its last one`,
    { tags: scenarioTags(scenario) },
    async ({ app, browser, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, scenario);
      await expect(screen.getByText('Inner scroll').first()).toBeVisible();
      const status = screen.getByTestId('mirror-status');
      if (isWeb(platform)) await status.scrollIntoView();
      else await scrollPageUntilVisible(screen, isMobile(platform), status);
      await atRest(status);
      await expect(screen.getByText('mirror scrollLeft 0', { exact: true })).toBeVisible();
      const mirror = screen.getByTestId('mirror');
      const box = await mirror.boundingBox();
      const first = await screen.getByText('Side 1', { exact: true }).boundingBox();
      // The first card is the right one of the two that show, and starts 160 of 240 px from the right end.
      expect(first.x, 'the first card is in the right part').toBeGreaterThan(box.x + box.width / 4);
      expect(first.x + first.width).toBeLessThanOrEqual(box.x + box.width + 1);

      const y = box.y + box.height / 2;
      for (let i = 0; i < 4 && !(await screen.getByText(END, { exact: true }).isVisible()); i++) {
        if (isWeb(platform)) {
          await browser.mouse.move(box.x + box.width / 2, y);
          await browser.mouse.wheel(-200, 0);
        } else if (isDesktop(platform)) await mirror.swipe({ direction: 'left' });
        else {
          const [from, to] = [box.x + box.width * 0.15, box.x + box.width * 0.85];
          await screen.swipe({ from: { x: from, y }, to: { x: to, y }, duration: 450 });
        }
        await atRest(status);
      }
      await expect(screen.getByText(END, { exact: true })).toBeVisible();
      const last = await screen.getByText('Side 3', { exact: true }).boundingBox();
      expect(last.x).toBeGreaterThanOrEqual(box.x - 1);
      expect(last.x + last.width).toBeLessThan(box.x + (box.width * 3) / 4);
    },
  );
}
