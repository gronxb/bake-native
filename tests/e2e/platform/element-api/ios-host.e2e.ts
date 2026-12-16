import { BUNDLES } from '@bake-native/testing/targets';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, SCENARIOS, scenarioTags } from '../../scenarios.ts';
import { expectPopoversPlaced } from '../../support/element-api/popovers.ts';
import { only } from '../../support/platform.ts';

// examples/element-api in the iOS Brownfield host: what only that host does with it.

test(
  'an open dialog keeps the page behind it from being pressed and gives it back',
  {
    tags: [...scenarioTags('element-api'), 'a11y'],
    ...only(
      ['ios'],
      'presses the page behind an aria-modal dialog at a point in the iOS host, where UIKit lists that page under the dialog (accessibilityViewIsModal hides it from VoiceOver, not from XCUITest)',
    ),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'element-api');
    const trigger = screen.getByRole('button', 'Open dialog');
    const corner = screen.getByRole('button', 'Top left');
    const behind = (await corner.boundingBox())!;
    await trigger.tap();
    // The log line is repeated inside the dialog: the page's own is behind it.
    const opened = screen.getByText('dialog open, focus: dialog-first', { exact: true }).first();
    await expect(opened).toBeVisible();
    await expect(screen.getByText('Edit profile', { exact: true })).toBeVisible();

    // A press where the page's corner button is: the dialog is modal, so nothing behind it runs.
    await screen.tapAt({ x: behind.x + behind.width / 2, y: behind.y + behind.height / 2 });
    await expect(screen.getByText('Edit profile', { exact: true })).toBeVisible();
    await expect(opened).toBeVisible();

    await screen.getByRole('button', 'Save').tap();
    await expect(screen.getByText('dialog unmounted after exit, focus: open-dialog', { exact: true })).toBeVisible();
    await expect(trigger).toBeVisible();
    await expect(corner).toBeVisible();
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
