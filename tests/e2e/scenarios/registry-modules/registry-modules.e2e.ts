import { expect, test } from 'e2e';
import { type Fixtures, scenarioTags } from '../../scenarios.ts';
import {
  APP,
  MODULE_PATTERNS,
  openNativeModulesTab,
  openVerifier,
  scrollToTestId,
  verifyModule,
} from '../../support/registry-modules/helpers.ts';
import { isMobile } from '../../support/platform.ts';

// Core system modules (app-info, store-review, secure-storage, linking, clipboard, haptics, share),
// the global 20/20 Run All verifier, and Brownfield's Native Modules tab navigation. On iOS and
// Android the modules are the registry's Swift and Kotlin compiled into the brownfield host app;
// on web they run their `.web.ts` implementations.

test.describe('registry modules', { tags: scenarioTags('registry-modules') }, () => {
  test('AppInfo reports the installed app and the device', async ({ app, device, platform, screen }: Fixtures) => {
    await openVerifier({ app, device, platform, screen });
    const nativeId = /^id: com\.bakenative\.examples\.brownfield$/;
    const want = {
      // examples/ios-brownfield/App/Info.plist; the web has no app version or device.
      web: {
        version: /^version: null \(null\)$/,
        id: /^id: http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
        device: /^device: null \/ null$/,
        os: /^os: (macOS|Linux|Windows) [\d.]*$/,
      },
      ios: {
        version: /^version: 1\.0 \(1\)$/,
        id: nativeId,
        device: /^device: iPhone\d+,\d+ \/ iPhone$/,
        os: /^os: iOS \d+\.\d+(\.\d+)?$/,
      },
      android: {
        version: /^version: \S+ \(\d+\)$/,
        id: nativeId,
        device: /^device: .+ \/ .+$/,
        os: /^os: Android \d+/,
      },
    }[platform as 'web' | 'ios' | 'android'];
    // The Android test-ID node wraps the visible text in a child node.
    await screen.getByTestId('app-version').filter({ hasText: want.version }).waitFor();
    await screen.getByTestId('bundle-id').filter({ hasText: want.id }).waitFor();
    await screen.getByTestId('device').filter({ hasText: want.device }).waitFor();
    await screen.getByTestId('os').filter({ hasText: want.os }).waitFor();
  });

  test('StoreReview settles where it is available and refuses where it is not', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await openVerifier({ app, device, platform, screen });
    await screen.getByTestId('review').tap();
    // iOS: StoreKit takes the request (a development build shows the prompt; it is not submitted).
    // Android: Play In-App Review. A device with the Play Store completes the flow (a build not
    // installed from Play shows no card); one without it reports isAvailable() false.
    const want = {
      web: /^review: unavailable$/,
      ios: /^review: requested$/,
      android: /^review: (requested|unavailable)$/,
    }[platform];
    const result = screen.getByTestId('review-result').filter({ hasText: want });
    if (platform === 'ios') {
      // A development build shows StoreKit's rating prompt, before or after the result renders, and
      // the app under it leaves the accessibility tree: close it ("Not Now"), then read the result.
      const notNow = screen.getByRole('button', /^(Not Now|지금 안 함)$/);
      await notNow.or(result).first().waitFor({ timeout: 15000 });
      await notNow.waitFor({ timeout: 5000 }).then(
        () => notNow.tap(),
        () => {},
      );
    }
    await result.waitFor();
  });

  test('SecureStorage keeps a value across a relaunch, in both layouts', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    const f = { app, device, platform, screen };
    const result = screen.getByTestId('secure-result');
    await openVerifier(f);
    if (platform === 'web') {
      await screen.getByTestId('secure-load').tap();
      await result.filter({ hasText: /^secure: load E_UNAVAILABLE$/ }).waitFor();
      return;
    }
    await screen.getByTestId('secure-clear').tap();
    await result.filter({ hasText: /^secure: cleared$/ }).waitFor();
    await screen.getByTestId('secure-save').tap();
    await result.filter({ hasText: /^secure: saved$/ }).waitFor();
    // A new process reads what the last one wrote: the Keychain / Keystore, not memory.
    await openVerifier(f);
    await screen.getByTestId('secure-load').tap();
    await result.filter({ hasText: /^secure: secret-1 \/ expo-1$/ }).waitFor();
    await screen.getByTestId('secure-load-sync').tap();
    await result.filter({ hasText: /^secure: secret-1 \/ expo-1 \(sync\)$/ }).waitFor();
    await screen.getByTestId('secure-clear').tap();
    await result.filter({ hasText: /^secure: cleared$/ }).waitFor();
    await screen.getByTestId('secure-load').tap();

    await result.filter({ hasText: /^secure: null \/ null$/ }).waitFor();
  });

  test("Linking opens the app's settings and its notification settings", async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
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
  });

  test('Clipboard round-trips text or reports permission/availability gate', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'clipboard', MODULE_PATTERNS.clipboard);
  });

  test('Haptics fires impact, notification, and selection feedback', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'haptics', MODULE_PATTERNS.haptics);
  });

  test('Share rejects empty content with E_ARGUMENT', async ({ app, device, platform, screen }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'share', MODULE_PATTERNS.share);
  });

  test('all 20 first-party modules pass together via Run All', async ({ app, device, platform, screen }: Fixtures) => {
    await openVerifier({ app, device, platform, screen });
    await screen.getByTestId('run-all').tap();
    await screen
      .getByTestId('run-all-summary')
      .filter({ hasText: /^all: 20\/20 passed$/ })
      .waitFor({ timeout: 30000 });
  });

  test('Native Modules tab navigates to focused module verifier', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    const f = { app, device, platform, screen };
    if (platform === 'web') {
      await openVerifier(f, 'crypto');
      await screen
        .getByTestId('active-filter')
        .filter({ hasText: /^Focused: crypto$/ })
        .waitFor();
      await screen.getByTestId('card-crypto').waitFor();
      await screen.getByTestId('test-crypto').tap();
      await screen.getByTestId('result-crypto').filter({ hasText: MODULE_PATTERNS.crypto }).waitFor({ timeout: 15000 });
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
  });
});
