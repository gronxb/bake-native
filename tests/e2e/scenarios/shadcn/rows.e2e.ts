import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';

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

    const icon = await atRest(screen.getByTestId('command-search-icon').first());
    const label = await atRest(screen.getByText('Search settings…', { exact: true }).first());
    const shortcut = await atRest(screen.getByText('⌘K', { exact: true }).first());
    expectLeftOfSameRow(icon, label);
    expectLeftOfSameRow(label, shortcut);

    const acme = await atRest(screen.getByText('Acme', { exact: true }).first());
    const settings = await atRest(screen.getByText('Settings', { exact: true }).first());
    expectLeftOfSameRow(acme, settings);
  },
);
