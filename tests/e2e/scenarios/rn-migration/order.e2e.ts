import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';

const asset = /Asset #(\d+)/;

// A collection exposes its clipped cells as list items. A list exposes the row
// buttons, including any overscan outside its scrollport. Neither tree is in y order.
async function expectAssets(screen: Screen, state: 'top' | 'scrolled' | 'gainers') {
  const list = screen.getByRole('list');
  const cells = screen.getByRole('listitem', asset);
  const rows = (await cells.count()) ? cells : screen.getByRole('button', asset);
  // Wait for deceleration before reading labels and geometry in separate calls.
  await atRest(rows.first());
  const port = (await list.count()) ? await list.boundingBox() : null;
  const labels = await rows.allTextContents();
  const boxes = await Promise.all((await rows.all()).map((row) => row.boundingBox()));
  expect(boxes.length).toBe(labels.length);
  const visible = boxes.flatMap((box, i) => {
    if (!box) throw new Error('Missing bounds for ' + labels[i]);
    if (box.height <= 0 || (port && (box.y >= port.y + port.height || box.y + box.height <= port.y))) return [];
    return [{ y: box.y, id: Number(asset.exec(labels[i])?.[1]) }];
  });
  const ids = visible.sort((a, b) => a.y - b.y).map((row) => row.id);
  expect(ids.length).toBeGreaterThan(2);
  if (state === 'scrolled') expect(ids[0]).toBeGreaterThan(1);
  const first = state === 'scrolled' ? ids[0] : 1;
  // Gainers keeps the odd asset IDs in their original order.
  const stride = state === 'gainers' ? 2 : 1;
  expect(ids).toEqual(ids.map((_, i) => first + i * stride));
}

test(
  'visible assets stay in order through scrolling and filtering',
  {
    tags: [...scenarioTags('rn-migration'), 'a11y'],
    timeout: 120000,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'rn-migration');
    await expect(screen.getByText(/5000 assets/)).toBeVisible();
    await expectAssets(screen, 'top');

    const list = screen.getByRole('list');
    const scroller = (await list.count()) ? list : screen;
    for (const direction of ['down', 'up'] as const) {
      await scroller.swipe({ direction });
      await expectAssets(screen, direction === 'down' ? 'scrolled' : 'top');
    }

    // Android exposes two switch nodes for the single Gainers control.
    const gainers = screen.getByRole('switch').first();
    await atRest(gainers);
    await gainers.tap();
    await expect(screen.getByText(/2500 assets/)).toBeVisible();
    await expectAssets(screen, 'gainers');
    await gainers.tap();
    await expect(screen.getByText(/5000 assets/)).toBeVisible();
    await expectAssets(screen, 'top');
  },
);
