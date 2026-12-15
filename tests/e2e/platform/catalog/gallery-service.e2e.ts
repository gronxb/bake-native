import { BUNDLES } from '@bake-native/testing/targets';
import { expect, test } from 'e2e';
import { type Fixtures, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// The photo library of the Brownfield host (a native host demo, not a screen of either renderer): the
// home lists it on both renderer tabs, so it opens from each, and its photo zoom, its standard push
// and its way back all stay inside the gallery's own stack until Close returns to the home.
for (const tab of ['react', 'octane'])
  test(
    `photo zoom and a standard push stay inside the gallery service (${tab} tab)`,
    {
      tags: scenarioTags('gallery'),
      ...only(['ios', 'android'], 'opens the photo library from a renderer tab of the native Brownfield home'),
      timeout: 180000,
    },
    async ({ device, platform, screen }: Fixtures) => {
      const android = platform === 'android';
      // The home opens on the tab the test names; the photo library is on both.
      await device!.openApp(android ? BUNDLES.androidBrownfield : BUNDLES.iosBrownfield, {
        relaunch: true,
        launchArguments: android ? ['-e', 'BakeE2ETab', tab] : ['-BakeE2ETab', tab],
      });
      const entry = screen.getByText('BakeNative Navigation', { exact: true });
      // The e2e build's home lists more rows than one screen holds: scroll down to the entry. The
      // list is long (every catalog row), and on a farm-leased emulator each scroll step, a swipe
      // and a fresh accessibility snapshot, takes seconds: the runner's default 30 s ran out
      // before the entry came up, so the scroll has 90 s of its own.
      await screen.scrollUntilVisible(entry, { direction: 'down', timeout: 90000 });
      await expect(entry).toBeVisible();
      await entry.tap();

      const library = screen.getByText('Library', { exact: true });
      await expect(library).toBeVisible();
      await expect(entry).not.toBeVisible();
      // A photo tile is pressed at its center, as a finger does. agent-device refuses a press on the
      // located tile on iOS as "covered" by the tile's own image (the same label and frame, a
      // descendant of the button); a press at a point is its documented way past that check.
      const pressTile = async (name: string) => {
        const box = (await screen.getByLabel(name, { exact: true }).boundingBox())!;
        await screen.tapAt({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      };
      await pressTile('Blue Coast');

      const info = screen.getByRole('button', 'Photo info');
      await expect(screen.getByTestId('expanded-photo')).toBeVisible();
      await expect(info).toBeVisible();
      await info.tap();
      await expect(
        screen.getByText('Clear water below the cliffs on a bright morning.', { exact: true }),
      ).toBeVisible();
      await screen.getByRole('button', 'Back to photo').tap();
      await expect(info).toBeVisible();
      await screen.getByRole('button', 'Back to library').tap();
      await expect(library).toBeVisible();

      await pressTile('The Lighthouse');
      await expect(screen.getByRole('image', 'The Lighthouse')).toBeVisible();
      await screen.getByRole('button', 'Back to library').tap();
      await expect(library).toBeVisible();

      await screen.getByRole('button', 'Close').tap();
      await expect(entry).toBeVisible();
    },
  );
