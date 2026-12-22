import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';

test(
  'Settings search and breadcrumb each occupy one row',
  { tags: scenarioTags('shadcn') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'shadcn');
    for (const [first, second] of [
      ['Search settings…', '⌘K'],
      ['Acme', 'Settings'],
    ]) {
      const left = await atRest(screen.getByText(first, { exact: true }).first());
      const right = await atRest(screen.getByText(second, { exact: true }).first());
      expect(left.x + left.width).toBeLessThanOrEqual(right.x);
      expect(Math.max(left.y, right.y)).toBeLessThan(Math.min(left.y + left.height, right.y + right.height));
    }
  },
);
