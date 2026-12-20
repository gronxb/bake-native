import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// React Native's Modal in tests/modal-dialog/react: a native close request (Android's system back,
// Escape on desktop and web) reaches its onRequestClose. The app keeps the first request open and
// hides the modal on the second. Before, an open <bake-modal> never joined the close-request
// stack, so back left the screen and Escape did nothing.

test(
  "a close request reaches a React Native Modal's onRequestClose until the app hides it",
  {
    tags: scenarioTags('modal-dialog'),
    ...only(
      ['android', 'macos', 'windows', 'web'],
      "Android Back or desktop and web Escape. iOS has only VoiceOver's scrub.",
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

for (const id of ['a11y-overlays', 'a11y-overlays-react'] as const) {
  test(
    id + ' cycles keyboard focus inside the active trap',
    {
      tags: scenarioTags(id),
      ...only(['web', 'macos', 'windows'], 'Requires a hardware keyboard for Tab traversal'),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByTestId('stack-open').tap();
      const first = screen.getByTestId('stack-next');
      const last = screen.getByTestId('stack-close');
      await first.press('Shift+Tab');
      await expect(last).toBeFocused();
      await last.press('Tab');
      await expect(first).toBeFocused();
    },
  );
}
