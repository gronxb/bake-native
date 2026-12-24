import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { isMobile, MACOS_NO_POINTER_GESTURE, only } from '../../support/platform.ts';
import { gutter, stageBox, underLoad } from '../../support/stress-views.ts';

for (const renderer of ['octane', 'react']) {
  const id = renderer === 'react' ? 'stress-views-react' : 'stress-views';
  test(
    renderer + ' keeps touches, drags and shockwaves under the finger after page scroll',
    { tags: scenarioTags(id), timeout: 180000, ...only(['ios', 'android', 'web', 'windows'], MACOS_NO_POINTER_GESTURE) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const hint = screen.getByTestId('hint');
      const count = screen.getByTestId('count-600');
      const before = await stageBox(screen);
      // The stage is 360 logical pixels wide. Device coordinates may be in physical pixels.
      const scale = before.width / 360;
      const point = (box: typeof before, x: number, y: number) => ({
        x: Math.round(box.x + x * scale),
        y: Math.round(box.y + y * scale),
      });
      const check = async (action: string, x: number, y: number, tolerance = 2) => {
        const pattern = new RegExp('^' + action + ' (-?[0-9]+), (-?[0-9]+)');
        await expect(hint).toHaveText(pattern, underLoad);
        const [, tx, ty] = (await hint.textContent())!.match(pattern)!;
        expect(Math.abs(Number(tx) - x), action + ' x: ' + tx + ' vs ' + x).toBeLessThanOrEqual(tolerance);
        expect(Math.abs(Number(ty) - y), action + ' y: ' + ty + ' vs ' + y).toBeLessThanOrEqual(tolerance);
      };

      await screen.tapAt(point(before, 105, 164));
      const { top, bottom } = gutter(before);
      const needsScroll = !(await count.isVisible());
      if (platform === 'web') await count.scrollIntoView();
      else await screen.swipe({ from: bottom, to: top, duration: 450 });
      await expect(count).toBeVisible(underLoad);
      await atRest(count);
      await check('Touch', 105, 164);
      const after = await stageBox(screen);
      if (needsScroll) expect(after.y).toBeLessThan(before.y);
      await screen.tapAt(point(after, 235, 203));
      await check('Touch', 235, 203);

      for (const x of [115, 245]) {
        await screen.swipe({ from: point(after, 180, 300), to: point(after, x, 150), duration: 800 });
        // The marker follows the last delivered move, which can precede lift by a frame.
        await check('Drag', x, 150, 12);
        expect(Math.abs((await stageBox(screen)).y - after.y)).toBeLessThanOrEqual(2 * scale);
        const target = point(after, x, 240);
        // Two separate driver presses can land more than 300 ms apart under load.
        if (isMobile(platform)) await device!.unstable_raw.client.interactions.press({ ...target, doubleTap: true });
        else await screen.doubleTapAt(target);
        await check('Shockwave', x, 240);
      }
    },
  );
}
