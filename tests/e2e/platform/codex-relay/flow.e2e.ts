import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { startE2eeRelayServer } from '../../support/codex-relay/relay-server.ts';
import { only } from '../../support/platform.ts';

test(
  'completes real E2EE pairing and navigates all upstream Codex Relay screens on Chromium',
  {
    tags: scenarioTags('codex-relay'),
    ...only(
      ['web'],
      'pairs with a relay server the test starts on 127.0.0.1 of the runner, which a device cannot reach',
    ),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    const relay = await startE2eeRelayServer();
    try {
      await openScenario({ app, device, platform }, 'codex-relay', {
        clearScreen: true,
      });

      // 1. Unpaired onboarding -> Scan QR modal -> real E2EE pairing URL handshake.
      await expect(screen.getByText('Connect to your computer')).toBeVisible();
      await expect(screen.getByText('Pair this phone once')).toBeVisible();
      await screen.getByText('Scan QR').tap();
      await expect(screen.getByText('Scan connection QR')).toBeVisible();
      await screen.getByTestId('manual-pairing-url-input').fill(relay.pairingUrl);
      await screen.getByTestId('manual-pairing-submit').tap();

      // 2. Paired live Chat timeline (decrypted over real E2EE session).
      await expect(screen.getByTestId('adaptive-panes')).toBeVisible();
      await expect(
        screen.getByText('End-to-end encrypted relay session active across all screens.').first(),
      ).toBeVisible();

      // 3. Power & Permissions sheets.
      await screen.getByLabel('Model GPT-6-Astra Medium').tap();
      await expect(screen.getByText('Power')).toBeVisible();
      await screen.getByLabel('Close Power').tap();

      await screen.getByLabel('Runtime mode Default').tap();
      await expect(screen.getByText('Permissions')).toBeVisible();
      await screen.getByLabel('Close Permissions').tap();

      // 4. Thread Drawer -> Settings -> verify live server details -> back to Chat.
      await screen.getByLabel('Open threads').tap();
      await expect(screen.getByText('Codex Relay')).toBeVisible();
      await screen.getByLabel('Settings').tap();
      await expect(screen.getByText('e2e-relay-host.local')).toBeVisible();
      await screen.getByLabel('Back to threads').tap();
      await expect(screen.getByTestId('adaptive-panes')).toBeVisible();

      // 5. Workspace Preview tabs (Git -> Files -> Markdown -> Web).
      await screen.getByLabel('Workspace preview').tap();
      await expect(screen.getByText('No workspace changes')).toBeVisible();
      await screen.getByLabel('Show Files tab').tap();
      await expect(screen.getByText('README.md').first()).toBeVisible();
      await screen.getByLabel('Show Markdown tab').tap();
      await expect(screen.getByText('Markdown Preview')).toBeVisible();
      await screen.getByLabel('Show Web tab').tap();
      await expect(screen.getByText('Go')).toBeVisible();
    } finally {
      await relay.close();
    }
  },
);
