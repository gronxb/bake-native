import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../scenarios';

async function stageBox(screen: Fixtures['screen']) {
  const box = await screen.getByTestId('stage').boundingBox();
  if (!box) throw new Error('Stress stage is not visible');
  return box;
}

// The stage captures drags, so only swipe in the gutter beside it.
function gutter(box: Awaited<ReturnType<typeof stageBox>>) {
  const x = box.x / 2;
  return { top: { x, y: box.y }, bottom: { x, y: box.y + box.width * 0.85 } };
}

// An Android accessibility snapshot during Auto can take over 20 s with 2,400 animated views.
const underLoad = { timeout: 60000 };

for (const renderer of ['octane', 'react']) {
  const id = renderer === 'react' ? 'stress-views-react' : 'stress-views';
  test(
    renderer + ' opens with one baked tile group before filling the iOS stage',
    { tags: scenarioTags(id), platforms: ['ios'], timeout: 90000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      // Hold the baked frame to catch a full synchronous mount without timing the device farm.
      await openScenario({ app, device, platform }, id, { holdHydration: true });
      const title = screen.getByTestId('title');
      await expect(title).toHaveText('100 native views');
      await expect(screen.getByTestId('stage')).toBeVisible();
      await openScenario({ app, device, platform }, id);
      await expect(title).toHaveText('2,400 native views');
      await expect(screen.getByTestId('views-per-frame')).toHaveText('0', underLoad);
    },
  );

  test(
    renderer + ' keeps touches, drags and shockwaves under the finger after page scroll',
    { tags: scenarioTags(id), timeout: 180000 },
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
        if (platform === 'web') await screen.doubleTapAt(target);
        else await device!.unstable_raw.client.interactions.press({ ...target, doubleTap: true });
        await check('Shockwave', x, 240);
      }
    },
  );

  test(
    renderer + ' settles in Touch and restarts Auto after changing the tile count',
    { tags: scenarioTags(id), timeout: 360000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const { top, bottom } = gutter(await stageBox(screen));
      // Read the count, FPS and writes in the same snapshot while the tiles move.
      const hud = screen.getByTestId(/^(title|fps|views-per-frame)$/);
      const writes = screen.getByTestId('views-per-frame');
      const scroll = platform !== 'web' && !(await screen.getByTestId('count-600').isVisible());

      for (const count of [600, 2400]) {
        if (scroll) await screen.swipe({ from: bottom, to: top, duration: 450 });
        await screen.getByTestId('count-' + count).tap();
        await screen.getByTestId('mode-auto').tap();
        await expect(screen.getByText('Speed 1.00x')).toBeVisible(underLoad);
        if (scroll) await screen.swipe({ from: top, to: bottom, duration: 450 });
        const title = count === 600 ? '600 native views' : '2,400 native views';
        await expect(hud).toHaveText([title, /^[1-9]\d*$/, '400'], underLoad);
        if (scroll) await screen.swipe({ from: bottom, to: top, duration: 450 });
        await screen.getByTestId('mode-touch').tap(underLoad);
        await expect(screen.getByTestId('hint')).toHaveText(/^Drag to part the tiles/, underLoad);
        if (scroll) await screen.swipe({ from: top, to: bottom, duration: 450 });
        await expect(writes).toHaveText('0', underLoad);
      }
    },
  );
}
