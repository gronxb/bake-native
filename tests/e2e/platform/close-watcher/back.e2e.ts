import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// Close requests and CloseWatcher (tests/close-watcher/react). The screen opens an in-app panel
// that a `CloseWatcher` closes. A close request (Android's system back; Escape on a keyboard on
// the desktop hosts and in Chromium, the reference) goes to the newest close watcher: the panel
// closes and the screen stays. With "Keep the panel" on, the watcher's `cancel` is canceled and
// the panel stays. With the panel closed there is no watcher, and Android's back is the
// Activity's again: the screen goes away.
//
// Before this, `CloseWatcher` was a build error on native targets and Android's back finished the
// screen's Activity from inside the panel. The panel's own Close button, the only way out on iOS,
// is scenarios/catalog/behavior.e2e.ts ("React panel closes explicitly even when back is guarded").

const tags = scenarioTags('close-watcher-react');
const closeRequest = only(
  ['android', 'web', 'macos', 'windows'],
  "sends the platform's close request: Android's system back, Escape on a hardware keyboard; iOS has neither",
);

/** The platform's close request. The engines post keys without modifier state and the contract has
 *  no Browser Back key, so Windows' Back keys (Browser Back, Alt+Left, the mouse back button) are
 *  not driven here. */
async function requestClose({ device, platform, screen }: Pick<Fixtures, 'device' | 'platform' | 'screen'>) {
  if (platform === 'android') return device!.back();
  return screen.getByText('Close watcher').first().press('Escape');
}

test(
  'a close request closes the open panel and the screen stays',
  { tags, ...closeRequest },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'close-watcher-react');
    await screen.getByRole('button', 'Open panel').tap();
    await expect(screen.getByText('Panel open', { exact: true })).toBeVisible();
    await requestClose({ device, platform, screen });
    await expect(screen.getByText('Panel closed', { exact: true }), 'the watcher closed the panel').toBeVisible();
    await expect(screen.getByText('Closed by back: 1'), 'its close event ran once').toBeVisible();
    await expect(screen.getByText('Close watcher').first(), 'the screen is still there').toBeVisible();
  },
);

test(
  'a canceled cancel keeps the panel open',
  { tags, ...closeRequest },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'close-watcher-react');
    await screen.getByRole('button', 'Keep the panel: off').tap();
    await screen.getByRole('button', 'Open panel').tap();
    await expect(screen.getByText('Panel open', { exact: true })).toBeVisible();
    await requestClose({ device, platform, screen });
    await expect(screen.getByText('Kept on back: 1'), 'cancel ran and was canceled').toBeVisible();
    await expect(screen.getByText('Panel open', { exact: true }), 'the panel stays').toBeVisible();
    await expect(screen.getByText('Closed by back: 0')).toBeVisible();
  },
);

test(
  'with no close watcher, Android back leaves the screen',
  { tags, ...only(['android'], "presses Android's system back with no close watcher, which finishes the Activity") },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'close-watcher-react');
    await screen.getByRole('button', 'Open panel').tap();
    await expect(screen.getByText('Panel open', { exact: true })).toBeVisible();
    await screen.getByRole('button', 'Close panel').tap();
    await expect(screen.getByText('Panel closed', { exact: true })).toBeVisible();
    await device!.back();
    await expect(screen.getByText('Close watcher'), 'the Activity finished').toBeHidden();
  },
);

test(
  'React close watcher intercepts predictive back, honors cancel preventDefault, and releases back when closed',
  { tags, ...only(['web', 'android'], 'checks Android back dispatch against Escape in Chromium') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'close-watcher-react');

    // 1. Open panel -> back closes the panel while keeping the screen open.
    await screen.getByRole('button', 'Open panel').tap();
    await expect(screen.getByText('Panel open', { exact: true })).toBeVisible();
    await requestClose({ device, platform, screen });
    await expect(screen.getByText('Panel closed', { exact: true })).toBeVisible();
    await expect(screen.getByText('Closed by back: 1')).toBeVisible();
    await expect(screen.getByText('Close watcher').first()).toBeVisible();

    // 2. With cancel preventDefault() enabled, back keeps the panel open and stays registered.
    await screen.getByRole('button', 'Keep the panel: off').tap();
    await expect(screen.getByRole('button', 'Keep the panel: on')).toBeVisible();
    await screen.getByRole('button', 'Open panel').tap();
    await expect(screen.getByText('Panel open', { exact: true })).toBeVisible();
    await requestClose({ device, platform, screen });
    await expect(screen.getByText('Kept on back: 1')).toBeVisible();
    await expect(screen.getByText('Panel open', { exact: true })).toBeVisible();
    await expect(screen.getByText('Closed by back: 1')).toBeVisible();

    // 3. Unblocking cancel lets the next back close the panel.
    await screen.getByRole('button', 'Keep the panel: on').tap();
    await expect(screen.getByRole('button', 'Keep the panel: off')).toBeVisible();
    await requestClose({ device, platform, screen });
    await expect(screen.getByText('Panel closed', { exact: true })).toBeVisible();
    await expect(screen.getByText('Closed by back: 2')).toBeVisible();
    await expect(screen.getByText('Close watcher').first()).toBeVisible();

    // 4. With no watcher remaining, Android back is released back to the host Activity.
    if (platform === 'android') {
      await device!.back();
      await expect(screen.getByText('Close watcher')).toBeHidden();
    }
  },
);

test(
  'on Android, back dismisses an open soft keyboard before closing the panel',
  {
    tags,
    ...only(
      ['android'],
      "presses Android's system back while the soft keyboard is open inside an active CloseWatcher panel",
    ),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'close-watcher-react');
    await screen.getByRole('button', 'Open panel').tap();
    await expect(screen.getByText('Panel open', { exact: true })).toBeVisible();
    await expect(screen.getByText('Keyboard: closed', { exact: true })).toBeVisible();

    await screen.getByRole('textbox', 'Panel input').tap();
    await expect(screen.getByText('Keyboard: open', { exact: true })).toBeVisible();

    // First Back press dismisses the soft keyboard without closing the panel's CloseWatcher.
    await device!.back();
    await expect(
      screen.getByText('Keyboard: closed', { exact: true }),
      'first back dismissed the soft keyboard',
    ).toBeVisible();
    await expect(
      screen.getByText('Panel open', { exact: true }),
      'panel stays open after dismissing the keyboard',
    ).toBeVisible();
    await expect(screen.getByText('Closed by back: 0')).toBeVisible();

    // Second Back press closes the panel via CloseWatcher while keeping the screen open.
    await device!.back();
    await expect(screen.getByText('Panel closed', { exact: true }), 'second back closed the panel').toBeVisible();
    await expect(screen.getByText('Closed by back: 1')).toBeVisible();
    await expect(screen.getByText('Close watcher').first()).toBeVisible();
  },
);
