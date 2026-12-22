import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { turnWindow } from '../../support/turn-window.ts';

// tests/visual-viewport/react shows two sizes that come from different places: `vv size` is
// useWindowDimensions() (no keyboard is open), `page` is the layout of a box as wide as the page and
// 100vh tall. Turning the window must change both to the same new size, and turning it back must
// bring the first one back.
type Size = { width: number; height: number };

async function readSize(screen: Fixtures['screen'], label: 'vv size' | 'page'): Promise<Size> {
  const text = String(await screen.getByText(new RegExp(`^${label}: \\d+x\\d+$`)).textContent());
  const [width, height] = text
    .slice(label.length + 2)
    .split('x')
    .map(Number);
  return { width, height };
}

/** Layout snaps to whole device pixels, so a rounded size may be one off. */
async function expectPageMatchesWindow(screen: Fixtures['screen']) {
  await expect
    .poll(async () => {
      const [shown, page] = [await readSize(screen, 'vv size'), await readSize(screen, 'page')];
      return Math.max(Math.abs(shown.width - page.width), Math.abs(shown.height - page.height));
    })
    .toBeLessThanOrEqual(1);
}

test(
  'useWindowDimensions and a 100vh page follow the window when it turns and turns back',
  { tags: scenarioTags('visual-viewport') },
  async ({ app, browser, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'visual-viewport');
    await expect(screen.getByText('vv kb: 0', { exact: true })).toBeVisible();
    await expectPageMatchesWindow(screen);
    const first = await readSize(screen, 'vv size');
    const firstText = `vv size: ${first.width}x${first.height}`;
    expect(first.height).toBeGreaterThan(first.width);
    await app.screenshot('1 first size');

    try {
      await turnWindow({ browser, device, platform }, 'landscape');
      // The shown size itself has to change: the page may already have its new layout.
      await expect(screen.getByText(firstText, { exact: true })).toHaveCount(0);
      await expectPageMatchesWindow(screen);
      const turned = await readSize(screen, 'vv size');
      expect(turned.width).toBeGreaterThan(turned.height);
      expect(turned.width).toBeGreaterThan(first.width);
      expect(turned.height).toBeLessThan(first.height);
      await app.screenshot('2 turned');
    } finally {
      // A device keeps its orientation after the test.
      if (device) await turnWindow({ device, platform }, 'portrait');
    }

    if (!device) await turnWindow({ browser, platform }, 'portrait');
    await expect(screen.getByText(firstText, { exact: true })).toBeVisible();
    await expectPageMatchesWindow(screen);
    await app.screenshot('3 first size again');
  },
);
