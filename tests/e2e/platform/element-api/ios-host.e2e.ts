import { BUNDLES } from '@bake-native/testing/targets';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, SCENARIOS, scenarioTags } from '../../scenarios.ts';
import { expectPopoversPlaced } from '../../support/element-api/popovers.ts';
import { only } from '../../support/platform.ts';

// examples/element-api in the iOS Brownfield host: what only that host does with it.

test(
  'an open dialog takes the page behind it out of the accessibility tree and gives it back',
  {
    tags: [...scenarioTags('element-api'), 'a11y'],
    ...only(
      ['ios'],
      'UIKit makes an aria-modal dialog the only thing assistive technology sees (accessibilityViewIsModal); the web engine lists an inert page and the desktop hosts keep it in their trees',
    ),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'element-api');
    const trigger = screen.getByRole('button', 'Open dialog');
    await trigger.tap();
    // The log line is repeated inside the dialog: the page's own is behind it.
    await expect(screen.getByText('dialog open, focus: dialog-first', { exact: true }).first()).toBeVisible();
    await expect(screen.getByText('Edit profile', { exact: true })).toBeVisible();
    await expect(trigger).toBeHidden();
    await expect(screen.getByRole('button', 'Top left')).toBeHidden();

    await screen.getByRole('button', 'Save').tap();
    await expect(screen.getByText('dialog unmounted after exit, focus: open-dialog', { exact: true })).toBeVisible();
    await expect(trigger).toBeVisible();
    await expect(screen.getByRole('button', 'Top left')).toBeVisible();
  },
);

test(
  'popovers are placed from element boxes after a prewarmed launch',
  {
    tags: scenarioTags('element-api'),
    ...only(
      ['ios'],
      'the iOS host prepares the first screen without JS on a prewarmed launch (-BakeE2EPrewarm) and adopts it; the element reads come after the adoption',
    ),
  },
  async ({ device, screen }: Fixtures) => {
    await device!.openApp(BUNDLES.iosBrownfield, {
      relaunch: true,
      launchArguments: ['-BakeE2EOpen', SCENARIOS['element-api'].screen, '-BakeE2EPrewarm', 'auto'],
    });
    await expect(screen.getByText('Open the dialog or a popover', { exact: true })).toBeVisible();
    await expectPopoversPlaced(screen);
  },
);
