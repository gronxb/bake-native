import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isDesktop, isWeb } from '../../support/platform.ts';

for (const id of ['offer-carousel', 'offer-carousel-react'] as const) {
  test(
    `${id} pauses rotation through a short drag, fling and reversal until the final page settles`,
    { tags: scenarioTags(id) },
    async ({ app, browser, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const strip = screen.getByTestId('offer-strip');
      const clock = screen.getByTestId('offer-clock');
      const phase = screen.getByTestId('offer-phase');
      await expect(phase).toHaveText('Playing');
      const box = await strip.boundingBox();
      const y = box.y + box.height / 2;
      if (isWeb(platform)) await browser.mouse.move(box.x + box.width / 2, y);
      async function swipe(kind: 'short' | 'fling' | 'back') {
        const reverse = kind === 'back';
        const short = kind === 'short';
        if (isWeb(platform)) {
          await browser.mouse.wheel(reverse ? -260 : short ? 70 : 360, 0);
        } else if (isDesktop(platform)) {
          // Desktop wheel distance scales with the target width. A slow swipe on the
          // 144px title stays below half a 240px page on both desktop engines.
          const target = short ? screen.getByTestId('offer-first-title') : strip;
          await target.swipe({ direction: reverse ? 'left' : 'right', momentum: short ? 'slow' : 'fast' });
        } else {
          const from = reverse ? 0.12 : 0.88;
          const to = reverse ? 0.88 : short ? 0.62 : 0.12;
          await screen.swipe({
            from: { x: box.x + from * box.width, y },
            to: { x: box.x + to * box.width, y },
            duration: short ? 650 : 100,
          });
        }
      }
      let page = 0;
      async function settled(count: number) {
        await expect
          .poll(async () => {
            const label = await phase.textContent();
            const match = /^(\d+) · (?:drag lift )+rest (\d+) ([→←]*) peak (\d+)$/.exec(label ?? '');
            if (!match || Number(match[1]) !== count) return false;
            const x = Number(match[2]);
            if (x > 1200 || x % 240 !== 0 || (count === 1 && x !== 0) || (count === 2 && x === 0)) return false;
            // Snapping back to the nearest page alone can move at most half a page.
            if (count === 3 && (!match[3].startsWith('→←') || Number(match[4]) - x <= 120)) return false;
            page = x / 240;
            const card = await screen.getByTestId('offer-' + page).boundingBox();
            return Math.abs(card.x - box.x) <= 2;
          })
          .toBe(true);
        const before = await clock.textContent();
        await expect.poll(async () => (await clock.textContent()) !== before).toBe(true);
      }
      await swipe('short');
      await settled(1);
      await swipe('fling');
      await settled(2);
      if (isDesktop(platform)) {
        // Space wheel inputs by a few frames within one 120ms burst. The
        // reported path must show both movements in order before one rest.
        const origin = screen.getByTestId('offer-' + page);
        async function reverse() {
          await new Promise((resolve) => setTimeout(resolve, 60));
          await swipe('back');
        }
        await Promise.all([swipe('fling'), reverse()]);
        await settled(3);
        await expect.poll(async () => Math.abs((await origin.boundingBox()).x - box.x)).toBeLessThanOrEqual(2);
        return;
      } else {
        await swipe('fling');
        await swipe('back');
      }
      await settled(3);
    },
  );
}
