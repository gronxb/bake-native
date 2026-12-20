import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isWeb, isMobile } from '../../support/platform.ts';

function pixel(png: PNG, x: number, y: number) {
  const i = 4 * (Math.floor(y) * png.width + Math.floor(x));
  return [...png.data.slice(i, i + 3)];
}

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  test(
    id + ' routes a floating overlay over two controlled levels and restores focus',
    { tags: scenarioTags(id) },
    async ({ app, browser, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const button = (name: string) => screen.getByTestId('stack-' + name);
      // XCTest reports keyboard focus for text inputs only. Read the button's :focus fill on iOS.
      const expectFocus = async (name: string) => {
        const target = button(name);
        if (platform !== 'ios') return expect(target).toBeFocused();
        await expect(target).toBeVisible();
        const box = await target.boundingBox();
        const png = PNG.sync.read(readFileSync(await app.screenshot('focus-' + name)));
        const scale = png.width / (2 * box.x + box.width);
        const [r, g, b] = pixel(png, (box.x + box.width - 5) * scale, (box.y + box.height / 2) * scale);
        expect(g - r).toBeGreaterThan(90);
        expect(g - b).toBeGreaterThan(60);
      };
      // XCTest treats the floating overlay's full frame as covering its pass-through area.
      const tap = async (name: string) => {
        const target = button(name);
        if (platform !== 'ios') return target.tap();
        const { x, y, width, height } = await target.boundingBox();
        await screen.tapAt({ x: x + width / 2, y: y + height / 2 });
      };
      const open = button('open');
      const y = (await open.boundingBox()).y;
      await open.tap();
      const next = button('next');
      await expectFocus('next');
      await expect(screen.getByText('Floating layer')).toBeVisible();
      const png = PNG.sync.read(readFileSync(await app.screenshot('explicit-backdrop')));
      // Compare against a normal #164c90 view in the same capture, in the display's color space.
      const list = button('scroll');
      const rect = await list.boundingBox();
      const scale = png.width / (2 * rect.x + rect.width);
      const blue = pixel(png, png.width / 2, (rect.y + rect.height / 2) * scale);
      expect(blue[2]).toBeGreaterThan(blue[1]);
      expect(blue[1]).toBeGreaterThan(blue[0]);
      expect(pixel(png, png.width * 0.08, png.height / 2)).toEqual(blue);
      const box = await next.boundingBox();
      const from = { x: box.x / 2, y: box.y + box.height / 2 };
      await screen.tapAt(from);
      await expect(button('count')).toHaveText('Outside 1');
      await screen.swipe({ from, to: { ...from, x: box.x + box.width / 2 }, duration: 350 });
      await expect(button('count')).toHaveText('Outside 1');
      await tap('next');
      await expect(screen.getByText('Tie levels')).toBeVisible();
      await tap('next');
      await expectFocus('detach');
      await tap('detach');
      await expectFocus('next');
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
      await tap('close');
      await expectFocus('open');
      expect((await open.boundingBox()).y).toBeCloseTo(y, 0);
    },
  );
}
