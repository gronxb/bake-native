import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isWeb, isMobile } from '../../support/platform.ts';

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  test(
    id + ' routes a floating overlay over two controlled levels and restores focus',
    { tags: scenarioTags(id) },
    async ({ app, browser, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const button = (name: string) => screen.getByTestId('stack-' + name);
      const open = button('open');
      const y = (await open.boundingBox()).y;
      await open.tap();
      const next = button('next');
      await expect(next).toBeFocused();
      await expect(screen.getByText('Floating layer')).toBeVisible();
      const png = PNG.sync.read(readFileSync(await app.screenshot('explicit-backdrop')));
      const i = 4 * (Math.floor(png.height / 2) * png.width + Math.floor(png.width * 0.08));
      expect([...png.data.slice(i, i + 3)]).toEqual([22, 76, 144]);
      const box = await next.boundingBox();
      const from = { x: box.x / 2, y: box.y + box.height / 2 };
      await screen.tapAt(from);
      await expect(button('count')).toHaveText('Outside 1');
      await screen.swipe({ from, to: { ...from, x: box.x + box.width / 2 }, duration: 350 });
      await expect(button('count')).toHaveText('Outside 1');
      await next.tap();
      await expect(screen.getByText('Tie levels')).toBeVisible();
      await next.tap();
      const detach = button('detach');
      await expect(detach).toBeFocused();
      await detach.tap();
      await expect(next).toBeFocused();
      const list = button('scroll');
      const rect = await list.boundingBox();
      if (isWeb(platform)) {
        await browser.mouse.move(from.x, from.y);
        await browser.mouse.wheel(0, 400);
        await browser.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
        await browser.mouse.wheel(0, 70);
      } else if (isMobile(platform)) {
        await screen.swipe({ from, to: { ...from, y: from.y / 2 }, duration: 350 });
        await list.swipe({ direction: 'down' });
      } else {
        await screen.swipe({ direction: 'down' });
        await list.swipe({ direction: 'down' });
      }
      await expect(screen.getByText('Inner scrolled')).toBeVisible();
      await button('close').tap();
      await expect(open).toBeFocused();
      expect((await open.boundingBox()).y).toBeCloseTo(y, 0);
    },
  );
}
