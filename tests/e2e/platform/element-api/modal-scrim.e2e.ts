import { BUNDLES } from '@bake-native/testing/targets';
import { expect, test } from 'e2e';
import { drag, type Modal, scrimStaysOverTheScreen, wheel } from '../../modal-scrim.ts';
import { type Fixtures, openScenario, SCENARIOS, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';
import { VIEWPORT } from '../../support/viewport.ts';

// The Dialog's scrim in examples/element-api (Octane, and its React port on the same stylesheet)
// covers the whole screen and stays there while the page behind scrolls, as a modal's scrim does
// in Chromium (scrim-coverage.ts, modal-scrim.ts).
//
// The scrim was `position: absolute; inset: 0` in the page box (`.app`), so it covered only the
// layout viewport: on iOS the Brownfield app's navigation bar, the status bar and the home
// indicator stayed bright, and in landscape the safe areas on both sides. It is `fixed` now, as
// shadcn/ui's is, and the host carries it through those bands.

const dialog: Modal = { kind: 'dialog', opener: 'Open dialog', reveal: 'down', title: 'Edit profile' };

test(
  "the dialog's scrim covers the screen and stays put while the page scrolls",
  {
    tags: [...scenarioTags('element-api'), 'parity'],
    ...only(
      ['web'],
      "reads the scrim at the edges of Chromium's viewport, the reference, and scrolls on it with the wheel",
    ),
  },
  async ({ app, platform, screen }: Fixtures) => {
    await openScenario({ app, platform }, 'element-api');
    await scrimStaysOverTheScreen(app, screen, VIEWPORT, dialog, wheel, 'web dialog');
  },
);

for (const [renderer, id] of [
  ['Octane', 'element-api'],
  ['React', 'element-api-react'],
] as const) {
  for (const orientation of ['portrait', 'landscape-left'] as const) {
    test(
      `the dialog's scrim covers the screen and its bands and stays put while the page scrolls (${renderer}, ${orientation})`,
      {
        tags: [...scenarioTags(id), 'parity'],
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
            launchArguments: ['-BakeE2EOpen', SCENARIOS[id].screen, '-BakeE2ERotates', 'YES'],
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
            dialog,
            drag,
            `ios ${renderer} ${orientation} dialog`,
          );
        } finally {
          await device!.setOrientation('portrait');
        }
      },
    );
  }
}
