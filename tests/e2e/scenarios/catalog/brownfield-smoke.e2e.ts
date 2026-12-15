import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

test(
  'Octane shadcn workspace settings switches tabs and updates controls',
  { tags: scenarioTags('shadcn'), timeout: 60000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'shadcn');
    await expect(screen.getByText('Notifications').first()).toBeVisible();

    const accountTab = platform === 'web' ? screen.getByRole('tab', 'Account') : screen.getByRole('button', 'Account');
    await accountTab.tap();
    await expect(screen.getByText('How others see you in the workspace.').first()).toBeVisible();
  },
);

test(
  'Element APIs opens modal dialog with focus management and places popovers',
  { tags: [...scenarioTags('element-api'), 'a11y'], timeout: 60000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'element-api');
    await expect(screen.getByText('Element APIs').first()).toBeVisible();

    await screen.getByRole('button', 'Open dialog').tap();
    await expect(screen.getByText('Edit profile').first()).toBeVisible();
    await expect(screen.getByText(/dialog open, focus: dialog-first/).first()).toBeVisible();
    await screen.getByRole('button', 'Cancel').tap();
    await expect(screen.getByText('Edit profile')).toBeHidden();

    await screen.getByRole('button', 'Top left').tap();
    await expect(screen.getByText(/Placement:/).first()).toBeVisible();
    await screen.getByRole('button', 'Close').tap();
    await expect(screen.getByText(/Placement:/)).toBeHidden();
  },
);

for (const react of [false, true]) {
  const uiSdkShowcase = react ? 'ui-sdk-showcase-react' : 'ui-sdk-showcase';
  test(
    (react ? 'React ' : 'Octane ') + 'UI SDK dashboard switches from Services to the deploy history',
    { tags: scenarioTags(uiSdkShowcase), timeout: 60000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, uiSdkShowcase);
      if (platform !== 'web')
        await screen.scrollUntilVisible(screen.getByText('Deploys', { exact: true }).first(), { direction: 'down' });
      await expect(screen.getByText('Services').first()).toBeVisible();
      await expect(screen.getByText('Deploys').first()).toBeVisible();

      const deploys = platform === 'web' ? screen.getByRole('tab', 'Deploys') : screen.getByText('Deploys').first();
      await deploys.tap();
      const history = screen.getByText('Last deploy 12 min ago', { exact: true });
      if (platform !== 'web') await screen.scrollUntilVisible(history, { direction: 'down' });
      await expect(history).toBeVisible();
    },
  );

  const sticky = react ? 'sticky-react' : 'sticky';
  test(
    (react ? 'React ' : 'Octane ') + 'Sticky popover increments on tap',
    { tags: scenarioTags(sticky), timeout: 60000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, sticky);
      await expect(screen.getByText('Sticky').first()).toBeVisible();
      await expect(screen.getByText('Popover 0').first()).toBeVisible();
      await screen.getByText('Popover 0').first().tap();
      await expect(screen.getByText('Popover 1').first()).toBeVisible();
    },
  );
}
