import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { cssScale } from '../../support/css-box.ts';

for (const id of ['streaming-chat', 'streaming-chat-octane'] as const) {
  test(
    id + ' keeps the title bar in place while toggling the thread sidebar',
    { tags: [...scenarioTags(id), 'a11y'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const toggle = screen.getByRole('button', 'Toggle sidebar');
      const refresh = screen.getByTestId('sync-threads');
      const bar = screen.getByTestId('topbar');
      await expect(refresh).toBeVisible();
      const scale = await cssScale(platform, device);
      const before = await atRest(bar);
      expect(Math.abs(before.height / scale - 34)).toBeLessThanOrEqual(1);

      await toggle.tap();
      await expect(refresh).toBeHidden();
      await expect(screen.getByTestId('thread-title')).toBeVisible();
      await expect(screen.getByTestId('stream-status')).toBeVisible();
      expect(await atRest(bar)).toEqual(before);

      await toggle.tap();
      await expect(refresh).toBeVisible();
      expect(await atRest(bar)).toEqual(before);
    },
  );
}
