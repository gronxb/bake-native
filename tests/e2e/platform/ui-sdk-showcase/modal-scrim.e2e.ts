import { BUNDLES } from '@bake-native/testing/targets';
import { expect, test } from 'e2e';
import { drag, type Modal, scrimStaysOverTheScreen, wheel } from '../../modal-scrim.ts';
import { type Fixtures, openScenario, SCENARIOS, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';
import { VIEWPORT } from '../../support/viewport.ts';

// The deploy dialog's and the service sheet's scrim covers the whole screen and stays there while
// the page behind scrolls, and the sheet sits on the screen's bottom edge
// (examples/ui-sdk-showcase: popovers with a `::backdrop` scrim and no scroll lock, so a scroll on
// the scrim scrolls the page, as in Chromium).
//
// On iOS the Brownfield app's page scrolls under a native large title that collapses as it
// scrolls, above the home indicator and, in landscape, inside the safe areas: the scrim was laid
// out in a layout viewport that moved up with the collapsing bar (sent again only once the scroll
// came to rest), so it rode up and left the bottom of the screen bright. It must cover every edge
// before and after the scroll, the bands included (scrim-coverage.ts, modal-scrim.ts).

const ID = 'ui-sdk-showcase';

const modals: Modal[] = [
  {
    kind: 'dialog',
    opener: 'Search commands',
    reveal: 'up',
    command: 'Deploy checkout-api v413',
    title: 'Choose how traffic moves to the new version.',
  },
  { kind: 'sheet', opener: 'Open checkout-api', reveal: 'down', title: 'Last deploy went out without errors.' },
];

for (const modal of modals) {
  test(
    `the ${modal.kind}'s scrim covers the screen and stays put while the page scrolls`,
    {
      tags: [...scenarioTags(ID), 'parity'],
      ...only(
        ['web'],
        "reads the scrim at the edges of Chromium's viewport, the reference, and scrolls on it with the wheel",
      ),
    },
    async ({ app, platform, screen }: Fixtures) => {
      await openScenario({ app, platform }, ID);
      await scrimStaysOverTheScreen(app, screen, VIEWPORT, modal, wheel, `web ${modal.kind}`);
    },
  );

  for (const orientation of ['portrait', 'landscape-left'] as const) {
    test(
      `the ${modal.kind}'s scrim covers the screen and its bands and stays put while the page scrolls (${orientation})`,
      {
        tags: [...scenarioTags(ID), 'parity'],
        timeout: 240000,
        ...only(
          ['ios'],
          "rotates the iPhone and reads the scrim over the Brownfield host's collapsing large title, home indicator and landscape safe areas",
        ),
      },
      async ({ app, device, screen }: Fixtures) => {
        await device!.setAppearance('light');
        try {
          // Orientation needs the app's session, so the app opens first, allowed to rotate.
          await device!.openApp(BUNDLES.iosBrownfield, {
            relaunch: true,
            launchArguments: ['-BakeE2EOpen', SCENARIOS[ID].screen, '-BakeE2ERotates', 'YES'],
          });
          await device!.setOrientation(orientation);
          // The rotation is over when the screen's tap space has the orientation's shape.
          await expect
            .poll(async () => {
              const { width, height } = await device!.viewport();
              return width > height;
            })
            .toBe(orientation !== 'portrait');
          await scrimStaysOverTheScreen(
            app,
            screen,
            await device!.viewport(),
            modal,
            drag,
            `ios ${orientation} ${modal.kind}`,
          );
        } finally {
          await device!.setOrientation('portrait');
        }
      },
    );
  }
}
