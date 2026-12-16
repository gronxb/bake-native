import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// React Native's Modal in tests/modal-dialog/react: a native close request (Android's system back,
// Escape on the desktop host) reaches its onRequestClose. The app keeps the first request open and
// hides the modal on the second. Before, an open <bake-modal> never joined the close-request
// stack, so back left the screen and Escape did nothing.

test(
  "a close request reaches a React Native Modal's onRequestClose until the app hides it",
  {
    tags: scenarioTags('modal-dialog'),
    ...only(
      ['android', 'macos', 'windows'],
      "sends the native close request a <bake-modal> joins: Android's system back, Escape on the desktop host; iOS has only VoiceOver's scrub, and the web Modal is a plain div with no close request",
    ),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'modal-dialog');
    await screen.getByRole('button', 'Open RN modal').tap();
    const open = screen.getByText('RN modal open');
    await expect(open).toBeVisible();
    const requestClose = () => (platform === 'android' ? device!.back() : open.first().press('Escape'));

    // The first request is kept open by the app: the modal stays, and the screen does not go away.
    await requestClose();
    await expect(screen.getByTestId('rn-requests')).toHaveText('rn modal requests: 1');
    await expect(open).toBeVisible();

    // The second request hides it.
    await requestClose();
    await expect(open).not.toBeVisible();
    await expect(screen.getByText('rn modal requests: 2')).toBeVisible();
  },
);
