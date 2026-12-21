import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { iosAccessibility } from '../../support/ios-accessibility.ts';
import { only } from '../../support/platform.ts';

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  test(
    id + ' VoiceOver can reach only modal controls until the modal closes',
    {
      tags: scenarioTags(id),
      ...only(['ios'], 'UIKit accessibilityViewIsModal limits VoiceOver traversal even when XCTest lists siblings'),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const buttons = async () =>
        (await iosAccessibility(device!)).filter((node) => node.traits.includes('button')).map((node) => node.label);
      const open = screen.getByTestId('stack-open');
      await expect(open).toBeVisible();
      const before = await buttons();
      expect(before).toContain('Open stack');
      expect(before).toContain('Details');

      await open.tap();
      const close = screen.getByTestId('stack-close');
      await expect(close).toBeVisible();
      const inside = await buttons();
      expect(inside).toContain('Show lower');
      expect(inside).toContain('Close stack');
      expect(inside.filter((name) => before.includes(name))).toEqual([]);

      const box = await close.boundingBox();
      await screen.tapAt({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      await expect(close).toHaveCount(0);
      expect(await buttons()).toEqual(before);
    },
  );
}
