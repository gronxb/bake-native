import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// The TabBar of Universal UI (examples/ui, both renderers). The About tab has two buttons that change the bar.

/** A tab by the name that a screen reader gets. Android's tab has a content description and no tab role. */
const tabOf = (screen: Screen, platform: string, name: string) =>
  platform === 'android' ? screen.getByLabel(name, { exact: true }) : screen.getByRole('tab', name);

for (const id of ['universal-ui', 'universal-ui-react'] as const) {
  test(
    `${id}: a tab without a label keeps its name`,
    { tags: [...scenarioTags(id), 'a11y'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await tabOf(screen, platform, 'About').tap();
      await screen.getByRole('button', 'Tabs as icons').tap();
      await expect(screen.getByRole('button', 'Tabs with names')).toBeVisible();
      await tabOf(screen, platform, 'Controls').tap();
      await expect(screen.getByRole('button', 'Edit name')).toBeVisible();
      await expect(tabOf(screen, platform, 'About'), 'the other tab').toBeVisible();
    },
  );

  test(
    `${id}: a disabled tab selects nothing until it is enabled again`,
    { tags: [...scenarioTags(id), 'a11y'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await tabOf(screen, platform, 'About').tap();
      await screen.getByRole('button', 'Turn Controls off').tap();
      const controls = tabOf(screen, platform, 'Controls');
      await expect(controls).toBeDisabled();
      // By its place: `tap` waits for a control that is enabled.
      const box = (await controls.boundingBox())!;
      const press = () => screen.tapAt({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      await press();
      const enable = screen.getByRole('button', 'Turn Controls on');
      await expect(enable, 'the page stays').toBeVisible();

      await enable.tap();
      await expect(controls).toBeEnabled();
      await press();
      await expect(screen.getByRole('button', 'Edit name'), 'the same press selects now').toBeVisible();
    },
  );
}
