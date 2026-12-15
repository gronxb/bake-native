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

async function runMobileVisibilityCycle(device: any, screen: Fixtures['screen'], platform: string) {
  const background = async (label: string) => {
    await device.home();
    // XCTest retains the background app's last tree. Verify both transitions in the
    // event log after reopening, when we can query the app again.
    if (platform === 'android') await expect(screen.getByText(label)).toBeHidden();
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

test(
  'visibilitychange when the app goes to the background and back (Android)',
  {
    tags: scenarioTags('page-visibility'),
    ...only(
      ['android'],
      'sends the app to the home screen, checks it left the screen, and reopens it (device.home, device.openApp)',
    ),
  },
  async ({ device, screen }: Fixtures) => {
    await runMobileVisibilityCycle(device, screen, 'android');
  },
);
