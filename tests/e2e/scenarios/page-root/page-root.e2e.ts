import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { cssBox, cssScale } from '../../support/css-box.ts';
import { isMobile, isWeb } from '../../support/platform.ts';

// `height: 100%` on `html`, `body` and `#root` and `display: flex` on `#root`: a page without a view around it fills
// the window. In a native screen the window of the page is the box that the screen gives it.
for (const id of ['page-root', 'page-root-react'] as const) {
  test(
    id + ' shares the height of the window between its header, middle and footer',
    { tags: scenarioTags(id) },
    async ({ app, browser, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await expect(screen.getByTestId('footer')).toBeVisible();
      const scale = await cssScale(platform, device);
      const box = async (testId: string) => cssBox(await screen.getByTestId(testId).boundingBox(), scale);
      const [header, middle, half, footer, corner] = [
        await box('header'),
        await box('middle'),
        await box('half'),
        await box('footer'),
        await box('corner'),
      ];
      const near = (value: number, expected: number, what: string) =>
        expect(Math.abs(value - expected), `${what}: ${value}, expected ${expected}`).toBeLessThanOrEqual(1);
      near(header.height, 56, 'height of the header');
      near(footer.height, 64, 'height of the footer');
      near(middle.y, header.y + header.height, 'top of the middle');
      near(footer.y, middle.y + middle.height, 'top of the footer');
      near(footer.y + footer.height, corner.y + corner.height, 'end of the footer, which is the end of the window');
      expect(middle.height, 'height of the middle').toBeGreaterThan(100);
      near(half.height, middle.height / 2, 'half of the middle');

      await screen.getByRole('button', 'Footer').tap();
      const pressed = screen.getByTestId('presses');
      await expect(pressed).toHaveText('pressed 1');

      // A text in a box of fixed size gets longer than the window, and short again. The page scrolls only in between.
      const scroll = async (down: boolean) => {
        if (isWeb(platform)) {
          await browser.mouse.move(100, 300);
          await browser.mouse.wheel(0, down ? 200 : -2000);
        } else if (isMobile(platform)) {
          // The way back is longer than the way there: the start of the page has to stop it, not the finger.
          const [from, to] = down ? (['65%', '40%'] as const) : (['30%', '75%'] as const);
          await screen.swipe({ from: { x: '50%', y: from }, to: { x: '50%', y: to }, duration: 900 });
        } else await screen.swipe({ direction: down ? 'down' : 'up' });
        // Four equal reads: the movement can start late.
        return cssBox(await atRest(screen.getByTestId('middle'), 8000, 4), scale).y;
      };
      near(await scroll(true), middle.y, 'top of the middle, with a page that has nothing below the window');
      await screen.getByRole('button', 'Footer').tap();
      await expect(pressed).toHaveText('pressed 2');
      const there = await scroll(true);
      const back = await scroll(false);
      const top = (await box('header')).y;
      console.log(`${id}: middle ${middle.y} -> ${there} -> ${back}, header ${header.y} -> ${top}`);
      expect(there, 'top of the middle, scrolled towards the end of the long text').toBeLessThan(middle.y - 50);
      near(back, middle.y, 'top of the middle, scrolled back');
      await screen.getByRole('button', 'Footer').tap();
      await expect(pressed).toHaveText('pressed 3');
      near(await scroll(true), middle.y, 'top of the middle, with the short text again');
    },
  );
}
