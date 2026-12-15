import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

for (const renderer of ['octane', 'react'] as const) {
  const id = renderer === 'react' ? 'universal-ui-react' : 'universal-ui';

  test(
    `${renderer} SwiftUI ContextMenu opens custom preview and runs top-level and submenu actions`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);

      const aboutTab =
        platform === 'android' ? screen.getByText('About', { exact: true }) : screen.getByRole('tab', 'About');
      await aboutTab.tap();
      await expect(screen.getByText(`@bake-native/${renderer}/ui`)).toBeVisible();

      const hasContextMenu = platform === 'ios' || (platform === 'web' && renderer === 'octane');
      if (!hasContextMenu) {
        await expect(screen.getByText('Hold for preview')).toBeHidden();
        return;
      }

      const trigger = screen.getByText('Hold for preview');
      await expect(trigger).toBeVisible();
      await expect(screen.getByText('Context menu: idle')).toBeVisible();

      const openMenu = () => (platform === 'web' ? trigger.secondaryTap() : trigger.longPress());

      // Open context menu, verify custom preview + actions, and run top-level Bookmark action.
      await openMenu();
      await expect(screen.getByText('Expanded post preview')).toBeVisible();
      await expect(screen.getByText('Bookmark')).toBeVisible();
      await screen.getByText('Bookmark').tap();
      await expect(screen.getByText('Context menu: Bookmarked')).toBeVisible();
      await expect(screen.getByText('Expanded post preview')).toBeHidden();

      // Re-open, expand nested submenu ("More actions"), and run destructive Mute action.
      await openMenu();
      await expect(screen.getByText('Expanded post preview')).toBeVisible();
      await screen.getByText('More actions').tap();
      await expect(screen.getByText('Mute')).toBeVisible();
      await screen.getByText('Mute').tap();
      await expect(screen.getByText('Context menu: Muted')).toBeVisible();
      await expect(screen.getByText('Expanded post preview')).toBeHidden();
    },
  );
}
