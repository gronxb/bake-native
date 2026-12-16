import { expect, test } from 'e2e';
import { type Fixtures, scenarioTags } from '../../scenarios.ts';
import { isMobile, only } from '../../support/platform.ts';
import {
  APP,
  MODULE_PATTERNS,
  openNativeModulesTab,
  openVerifier,
  scrollToTestId,
  verifyModule,
} from '../../support/registry-modules/helpers.ts';

// The registry-module tests that cannot run on all five targets. The others are under
// scenarios/registry-modules/.

test.describe('registry modules', { tags: scenarioTags('registry-modules') }, () => {
  test(
    "Linking opens the app's settings and its notification settings",
    only(
      ['ios', 'android', 'web'],
      'leaves the app for the system Settings and comes back with the device fixture; a desktop run has no way to close the Settings window the call opens',
    ),
    async ({ app, device, platform, screen }: Fixtures) => {
      const f = { app, device, platform, screen };
      const result = screen.getByTestId('settings-result');
      await openVerifier(f);
      if (platform === 'web') {
        await screen.getByTestId('settings-app').tap();
        await result.filter({ hasText: /^settings: E_UNAVAILABLE$/ }).waitFor();
        return;
      }
      // The settings page comes to the front (iOS answers the open with success only then); back in
      // the app, the call has resolved.
      for (const [id, want] of [
        ['settings-app', /^settings: opened app$/],
        ['settings-notifications', /^settings: opened notifications$/],
      ] as const) {
        await screen.getByTestId(id).tap();
        if (platform === 'android') {
          try {
            await expect(screen.getByTestId(id)).toBeHidden({ timeout: 15000 });
            await device.back();
          } catch (err) {
            if (
              !(await screen
                .getByTestId(id)
                .isVisible()
                .catch(() => false))
            ) {
              await device.back().catch(() => {});
            }
            throw err;
          }
        } else if (isMobile(platform)) await device.openApp(APP);
        await result.filter({ hasText: want }).waitFor();
      }
    },
  );

  test(
    'Haptics fires impact, notification, and selection feedback',
    only(
      ['ios', 'android', 'web', 'macos'],
      'the Haptics module has no Windows implementation: its calls are no-ops there',
    ),
    async ({ app, device, platform, screen }: Fixtures) => {
      await verifyModule({ app, device, platform, screen }, 'haptics', MODULE_PATTERNS.haptics);
    },
  );

  test(
    'Native Modules tab navigates to focused module verifier',
    only(
      ['ios', 'android', 'web'],
      'opens one module from the Native Modules tab of the Brownfield host, or from a focused link on the web; the desktop host has neither the tab nor initial props',
    ),
    async ({ app, device, platform, screen }: Fixtures) => {
      const f = { app, device, platform, screen };
      if (platform === 'web') {
        await openVerifier(f, 'crypto');
        await screen
          .getByTestId('active-filter')
          .filter({ hasText: /^Focused: crypto$/ })
          .waitFor();
        await screen.getByTestId('card-crypto').waitFor();
        await screen.getByTestId('test-crypto').tap();
        await screen
          .getByTestId('result-crypto')
          .filter({ hasText: MODULE_PATTERNS.crypto })
          .waitFor({ timeout: 15000 });
        await screen.getByTestId('show-all').tap();
        await screen.getByTestId('run-all').waitFor();
        await screen.getByTestId('card-app-info').waitFor();
        return;
      }
      await openNativeModulesTab(f);
      await screen.getByTestId('nm-all').waitFor();
      await screen.getByTestId('nm-app-info').waitFor();
      const cryptoRow = await scrollToTestId(screen, platform, 'nm-crypto');
      await cryptoRow.tap();
      await screen
        .getByTestId('active-filter')
        .filter({ hasText: /^Focused: crypto$/ })
        .waitFor();
      await screen.getByTestId('card-crypto').waitFor();
      await screen.getByTestId('test-crypto').tap();
      await screen.getByTestId('result-crypto').filter({ hasText: MODULE_PATTERNS.crypto }).waitFor({ timeout: 15000 });
    },
  );
});
