import { BUNDLES } from '@bake-native/testing/targets';
import { expect, test } from 'e2e';
import { drag, type Modal, scrimStaysOverTheScreen, wheel } from '../../modal-scrim.ts';
import { type Fixtures, openScenario, SCENARIOS, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';
import { VIEWPORT } from '../../support/viewport.ts';

// A Dialog's and a bottom Sheet's scrim covers the whole screen and stays there while the page
// behind is scrolled at, and the Sheet sits on the screen's bottom edge (examples/shadcn: both
// are popovers in the top layer, the scrim their `::backdrop`, a fixed box with `inset: 0`).
// Chromium is the reference. On iOS the page lies inside the navigation bar, the home indicator
// and, in landscape, the safe areas on both sides: the scrim and the Sheet reach the screen's
// edges through them, in portrait and in landscape (scrim-coverage.ts, modal-scrim.ts). On Android
// the same through the host's header bar and the system bars.
//
// That the page behind does not scroll, and that a tap on the scrim closes the modal, on every
// target: scenarios/shadcn/modal-scroll-lock.e2e.ts.

const ID = 'shadcn';

const modals: Modal[] = [
  { kind: 'dialog', opener: 'Invite people', reveal: 'down', title: 'Invite to Acme' },
  { kind: 'sheet', opener: 'Review seat change', reveal: 'down', title: 'Change seats' },
];

for (const modal of modals) {
  test(
    `the ${modal.kind}'s scrim covers the screen and stays put`,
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
      `the ${modal.kind}'s scrim covers the screen and its bands and stays put (${orientation})`,
      {
        tags: [...scenarioTags(ID), 'parity'],
        timeout: 240000,
        ...only(
          ['ios'],
          "rotates the iPhone and reads the scrim over the Brownfield host's navigation bar, home indicator and landscape safe areas",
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

  test(
    `the ${modal.kind}'s scrim covers the screen and its bands and stays put (Android)`,
    {
      tags: [...scenarioTags(ID), 'parity'],
      timeout: 240000,
      ...only(
        ['android'],
        "reads the scrim over the Brownfield host's header bar and the system bars in a device screenshot, and drags on it",
      ),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      await device!.setAppearance('light');
      await openScenario({ app, device, platform }, ID);
      await scrimStaysOverTheScreen(app, screen, await device!.viewport(), modal, drag, `android ${modal.kind}`);
    },
  );
}
