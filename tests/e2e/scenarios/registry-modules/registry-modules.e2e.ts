import { test } from 'e2e';
import { type Fixtures, scenarioTags } from '../../scenarios.ts';
import { hostedOnly } from '../../support/hosted-only.ts';
import { MODULE_PATTERNS, openVerifier, verifyModule } from '../../support/registry-modules/helpers.ts';
import type { Platform } from '../../support/platform.ts';

// Core system modules (app-info, store-review, secure-storage, clipboard, share) and the global
// 20/20 Run All verifier. On iOS and Android the modules are the registry's Swift and Kotlin
// compiled into the brownfield host app; on web they run their `.web.ts` implementations; on
// macOS and Windows they are the registry's Swift and Rust in the app's module plugin, which the
// desktop host loads. The tests of Haptics, of the system Settings pages of Linking and of the
// Native Modules tab cannot run on all five targets: they are under platform/registry-modules/.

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
      // The Info.plist tests/e2e/prepare/desktop-host.ts writes; the Mac's model and computer name.
      macos: {
        version: /^version: 1\.0\.0 \(1\)$/,
        id: /^id: com\.bakenative\.e2e\.desktop$/,
        device: /^device: .+ \/ .+$/,
        os: /^os: macOS \d+\.\d+(\.\d+)?$/,
      },
      // The host executable carries no version resource, and an unpackaged app's id is its name.
      windows: {
        version: /^version: null \(null\)$/,
        id: /^id: bakenative-app$/,
        device: /^device: .+ \/ .+$/,
        os: /^os: Windows \d+\.\d+\.\d+$/,
      },
    }[platform as Platform];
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
    hostedOnly(platform, 'store review');
    await openVerifier({ app, device, platform, screen });
    await screen.getByTestId('review').tap();
    // iOS: StoreKit takes the request (a development build shows the prompt; it is not submitted).
    // Android: Play In-App Review. A device with the Play Store completes the flow (a build not
    // installed from Play shows no card); one without it reports isAvailable() false.
    // macOS: StoreKit takes the request in the front window (no prompt outside the Mac App Store),
    // and refuses when no window offers a view controller to show it in.
    // Windows: no rating prompt the module can show, so isAvailable() is false.
    const want = {
      web: /^review: unavailable$/,
      ios: /^review: requested$/,
      android: /^review: (requested|unavailable)$/,
      macos: /^review: (requested|E_UNAVAILABLE no window is in front to show the rating prompt in)$/,
      windows: /^review: unavailable$/,
    }[platform as Platform];
    const result = screen.getByTestId('review-result').filter({ hasText: want });
    if (platform === 'ios') {
      // A development build shows StoreKit's rating prompt, before or after the result renders, and
      // the app under it leaves the accessibility tree: close it ("Not Now") whenever it appears,
      // then read the result behind it.
      const notNow = screen.getByRole('button', /^(Not Now|지금 안 함)$/);
      for (let i = 0; i < 3; i++) {
        await notNow.or(result).first().waitFor({ timeout: 15000 });
        if (await notNow.isVisible()) {
          await notNow.tap();
          continue;
        }
        if (await result.isVisible()) return;
      }
    }
    await result.waitFor();
  });

  test('SecureStorage keeps a value across a relaunch, in both layouts', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    hostedOnly(platform, 'keychain');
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
    // Save writes `secret-1` in the module's layout, then `expo-1` in expo-secure-store's. Windows
    // has one layout (SecureStorage.native.ts: `format` is ignored there), so the second write
    // replaces the first; every other store keeps the two apart.
    const [loaded, loadedSync] =
      platform === 'windows'
        ? [/^secure: expo-1 \/ expo-1$/, /^secure: expo-1 \/ expo-1 \(sync\)$/]
        : [/^secure: secret-1 \/ expo-1$/, /^secure: secret-1 \/ expo-1 \(sync\)$/];
    // A new process reads what the last one wrote: the Keychain / Keystore / Credential Manager,
    // not memory.
    await openVerifier(f);
    await screen.getByTestId('secure-load').tap();
    await result.filter({ hasText: loaded }).waitFor();
    await screen.getByTestId('secure-load-sync').tap();
    await result.filter({ hasText: loadedSync }).waitFor();
    await screen.getByTestId('secure-clear').tap();
    await result.filter({ hasText: /^secure: cleared$/ }).waitFor();
    await screen.getByTestId('secure-load').tap();

    await result.filter({ hasText: /^secure: null \/ null$/ }).waitFor();
  });

  test('Clipboard round-trips text or reports permission/availability gate', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    hostedOnly(platform, 'clipboard');
    await verifyModule({ app, device, platform, screen }, 'clipboard', MODULE_PATTERNS.clipboard);
  });

  test('Share rejects empty content with E_ARGUMENT', async ({ app, device, platform, screen }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'share', MODULE_PATTERNS.share);
  });

  test('all 20 first-party modules pass together via Run All', async ({ app, device, platform, screen }: Fixtures) => {
    hostedOnly(platform, 'clipboard, keychain and store review');
    await openVerifier({ app, device, platform, screen });
    await screen.getByTestId('run-all').tap();
    await screen
      .getByTestId('run-all-summary')
      .filter({ hasText: /^all: 20\/20 passed$/ })
      .waitFor({ timeout: 30000 });
  });
});
