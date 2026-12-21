import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  test(
    id + ' Back or Escape dismisses only the top modal and leaves the lower one interactive',
    {
      tags: scenarioTags(id),
      ...only(
        ['android', 'web', 'macos', 'windows'],
        'Android system Back or hardware Escape, neither available on iOS',
      ),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const open = screen.getByTestId('stack-open');
      const next = screen.getByTestId('stack-next');
      const top = screen.getByTestId('stack-detach');
      await open.tap();
      await next.tap();
      // The second modal starts below the first. Tying their levels puts the newer one on top.
      await expect(screen.getByText('Tie levels')).toBeVisible();
      await next.tap();
      await expect(top).toBeFocused();
      if (platform === 'android') await device!.back();
      else await top.press('Escape');
      await expect(top).toHaveCount(0);
      await expect(next).toBeFocused();
      await expect(screen.getByText('Show lower')).toBeVisible();
      await screen.getByTestId('stack-close').tap();
      await expect(next).toHaveCount(0);
      await expect(open).toBeFocused();
    },
  );
}
