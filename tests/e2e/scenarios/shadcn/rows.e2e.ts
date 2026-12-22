import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { measureSingleRowInk } from '../../support/row-pixels.ts';
import { VIEWPORT } from '../../support/viewport.ts';

function expectLeftOfSameRow(
  left: { x: number; y: number; width: number; height: number },
  right: { x: number; y: number; width: number; height: number },
) {
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  expect(Math.max(left.y, right.y)).toBeLessThan(Math.min(left.y + left.height, right.y + right.height));
}

test(
  'Settings search and breadcrumb each occupy one row',
  { tags: scenarioTags('shadcn') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'shadcn');

    // Breadcrumb: Acme sits strictly left of Settings on the same vertical band.
    const acme = await atRest(screen.getByText('Acme', { exact: true }).first());
    const settings = await atRest(screen.getByText('Settings', { exact: true }).first());
    expectLeftOfSameRow(acme, settings);

    // Search trigger keeps accessibilityRole="button" (which collapses child text on Apple AX),
    // so assert its single-row layout from the rendered button box and screenshot pixels:
    // foreground ink on both the left and right ends of its middle band, and zero overflow below.
    const search = await atRest(screen.getByRole('button', 'Search settings, open command palette').first());
    const viewportWidth = device ? (await device.viewport()).width : VIEWPORT.width;
    const png = PNG.sync.read(readFileSync(await app.screenshot('shadcn-search-row')));
    const ink = measureSingleRowInk(png, search, viewportWidth);

    expect(ink.leftInk, 'search button must render icon/label ink on its left side').toBeGreaterThan(0);
    expect(ink.rightInk, 'search button must render shortcut ink on its right side').toBeGreaterThan(0);
    expect(ink.belowOverflowInk, 'search button content must not overflow below its box').toBe(0);
  },
);
