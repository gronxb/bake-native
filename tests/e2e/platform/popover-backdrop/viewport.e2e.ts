import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectDialogScrim, shot } from '../../scrim-coverage.ts';
import { only } from '../../support/platform.ts';
import { VIEWPORT } from '../../support/viewport.ts';

// tests/popover-backdrop: a popover inside a transformed card is still a top-layer box, so its
// `::backdrop` dims the whole viewport, not the card (scrim-coverage.ts reads the screenshot's
// edges and corners). The press through a menu's backdrop is scenarios/popover-backdrop.

test(
  'a top-layer backdrop under a transform dims the whole viewport',
  {
    tags: [...scenarioTags('popover-backdrop'), 'parity'],
    ...only(
      ['web', 'ios'],
      "reads the dimmed pixels at the screenshot's edges: the page fills Chromium's and, with the host's bands, the iPhone's; a desktop window's screenshot starts with the host's title bar",
    ),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    if (platform === 'ios') await device!.setAppearance('light');
    await openScenario({ app, device, platform }, 'popover-backdrop');
    await screen.getByRole('button', 'Open viewport dialog').tap();
    await expect(screen.getByText('Viewport dialog is open')).toBeVisible();

    const size = platform === 'ios' ? await device!.viewport() : VIEWPORT;
    expectDialogScrim(await shot(app, 'viewport-dialog', size), platform === 'ios' ? 'iOS' : 'Chromium');
  },
);
