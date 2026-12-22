import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { box } from '../../support/norrow/browse.ts';
import { ariaRole } from '../../support/platform.ts';

for (const id of ['norrow', 'norrow-react'] as const) {
  test(
    id + ' stretches auto-width Pressable rows across the Browse list',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen
        .getByRole(ariaRole(platform, 'tab', 'button'), 'Browse')
        .first()
        .tap();
      // Different label widths expose buttons that shrink to their contents inside a block slot.
      const list = () => (platform === 'ios' ? device!.locator('role=collection') : screen.getByRole('list'));
      for (const name of ['Compact stool, $176', 'Compact sunglasses, $87']) {
        const row = () => screen.getByRole('button', name);
        await expect(row()).toBeVisible();
        const bounds = await box(list);
        const button = await box(row);
        expect(bounds.width).toBeGreaterThan(0);
        expect(Math.abs(button.x - bounds.x), name + ' left edge').toBeLessThanOrEqual(0.5);
        expect(Math.abs(button.width - bounds.width), name + ' width').toBeLessThanOrEqual(0.5);
      }
    },
  );
}
