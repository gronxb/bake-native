import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { iosAccessibility } from '../../support/ios-accessibility.ts';
import { type Box, box } from '../../support/norrow/browse.ts';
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
      // This list scrolls with the page, so on iOS it is a plain view that UIKit marks as a list.
      // XCUITest leaves such a view out. The app's own walk has it. The screen must hold only one, and it
      // must be the list of this row.
      const listBox = async (row: string): Promise<Box> => {
        if (platform !== 'ios') return box(() => screen.getByRole('list'));
        const lists = (await iosAccessibility(device!)).filter((node) => node.containerType === 'list');
        expect(lists.length, 'list containers on the screen').toBe(1);
        const { children = [], frame } = lists[0]!;
        expect(
          children.map((node) => node.label),
          'rows of the list container',
        ).toContain(row);
        if (!frame) throw new Error('the list container has no frame');
        return frame;
      };
      for (const name of ['Compact stool, $176', 'Compact sunglasses, $87']) {
        const row = () => screen.getByRole('button', name);
        await expect(row()).toBeVisible();
        const bounds = await listBox(name);
        const button = await box(row);
        expect(bounds.width).toBeGreaterThan(0);
        expect(Math.abs(button.x - bounds.x), name + ' left edge').toBeLessThanOrEqual(0.5);
        expect(Math.abs(button.width - bounds.width), name + ' width').toBeLessThanOrEqual(0.5);
      }
    },
  );
}
