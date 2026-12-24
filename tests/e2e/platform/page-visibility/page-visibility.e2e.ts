import { type Adb, adbFixture } from '@bake-native/testing/adb';
import { BUNDLES } from '@bake-native/testing/targets';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// tests/page-visibility: document.visibilityState starts "visible" (also in the first render) and
// a visibilitychange event reports each change with the new document.visibilityState and
// document.hidden: the app going to the home screen is hidden, opening it again visible. Calling
// document.removeEventListener('visibilitychange', ...) stops subsequent transitions.
//
// The initial state and Stop listening are the common test (scenarios/page-visibility). Only a
// phone sends the app away and brings it back: headless Chromium keeps every tab visible and no
// desktop engine minimises a window, so the hidden / visible round trip is bound to iOS and Android.

const androidTest = test.extend<{ adb: Adb }>({ adb: adbFixture() });

async function exampleActivityState(adb: Adb) {
  const dump = await adb.shell('dumpsys activity activities', { timeoutMs: 3000 });
  const activity = dump
    .split(/^\s*\* Hist\s+/m)
    .find((entry) => entry.split('\n', 1)[0].includes(`${BUNDLES.androidBrownfield}/.ExampleActivity `));
  return activity?.match(/\b(?:mState|state)=(\w+)/)?.[1] ?? 'ExampleActivity state unavailable';
}

/**
 * Opens a system activity over the app that covers it only in part. The volume panel exists from Android 10
 * (API 29) on. Android 9 asks with a dialog whether Wi-Fi scanning may stay on; Back declines and changes
 * nothing. It gets a task of its own (FLAG_ACTIVITY_MULTIPLE_TASK): in the task of an open Settings screen,
 * that screen would come forward too and hide the app.
 */
async function openTranslucentPanel(adb: Adb) {
  const api = Number(await adb.getprop('ro.build.version.sdk'));
  await adb.shell(
    api >= 29
      ? 'am start -W -a android.settings.panel.action.VOLUME'
      : 'am start -W -f 0x08000000 -a android.net.wifi.action.REQUEST_SCAN_ALWAYS_AVAILABLE',
  );
}

async function runMobileVisibilityCycle(device: any, screen: Fixtures['screen'], platform: string, adb?: Adb) {
  const background = async (label: string) => {
    await device.home();
    // XCTest retains the background app's last tree. Verify both transitions in the
    // event log after reopening, when we can query the app again.
    if (adb) {
      await expect(screen.getByText(label)).toBeHidden();
      // The launcher can appear before the app window actually stops.
      await expect.poll(() => exampleActivityState(adb), { timeout: 10000 }).toBe('STOPPED');
    }
  };
  await openScenario({ device, platform }, 'page-visibility');
  await expect(screen.getByText('first render: visible')).toBeVisible();
  await expect(screen.getByText('now: visible')).toBeVisible();
  await expect(screen.getByText('changes: none')).toBeVisible();
  await expect(screen.getByText('listening: on')).toBeVisible();

  await background('now: visible');
  await device.openApp(platform === 'ios' ? BUNDLES.iosBrownfield : BUNDLES.androidBrownfield);
  // Exactly one event each way: a repeated hidden or visible would add to the text.
  await expect(screen.getByText(/^changes: hidden\/true visible\/false$/)).toBeVisible();
  await expect(screen.getByText('now: visible')).toBeVisible();

  // Remove the visibilitychange listener and verify another background/foreground cycle emits nothing.
  await screen.getByRole('button', 'Stop listening').tap();
  await expect(screen.getByText('listening: off')).toBeVisible();
  await background('listening: off');
  await device.openApp(platform === 'ios' ? BUNDLES.iosBrownfield : BUNDLES.androidBrownfield);
  await expect(screen.getByText('listening: off')).toBeVisible();
  await expect(screen.getByText(/^changes: hidden\/true visible\/false$/)).toBeVisible();
}

test(
  'visibilitychange when the app goes to the background and back (iOS)',
  {
    tags: scenarioTags('page-visibility'),
    ...only(['ios'], 'sends the app to the home screen and reopens it (device.home, device.openApp)'),
  },
  async ({ device, screen }: Fixtures) => {
    await runMobileVisibilityCycle(device, screen, 'ios');
  },
);

androidTest(
  'visibilitychange when the app goes to the background and back (Android)',
  {
    tags: scenarioTags('page-visibility'),
    ...only(
      ['android'],
      'sends the app to the home screen, checks it left the screen, and reopens it (device.home, device.openApp)',
    ),
  },
  async ({ device, screen, adb }: Fixtures & { adb: Adb }) => {
    await runMobileVisibilityCycle(device, screen, 'android', adb);
  },
);

androidTest(
  'a translucent panel interrupts AppState without hiding the page',
  {
    tags: scenarioTags('page-visibility'),
    ...only(['android'], 'a system panel, or a system dialog on Android 9, pauses the activity underneath it'),
  },
  async ({ device, screen, adb }: Fixtures & { adb: Adb }) => {
    await openScenario({ device, platform: 'android' }, 'page-visibility');
    await expect(screen.getByText('AppState active')).toBeVisible();
    await openTranslucentPanel(adb);
    await expect.poll(() => exampleActivityState(adb), { timeout: 10000 }).toBe('PAUSED');
    await device!.back();
    await expect(screen.getByText(/^AppState inactive active$/)).toBeVisible();
    await expect(screen.getByText('now: visible')).toBeVisible();
    await expect(screen.getByText('changes: none')).toBeVisible();
  },
);
