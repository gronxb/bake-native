import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

test(
  'Dedicated Worker computes catalog search and hashes off-thread, keeps UI responsive under load, terminates cleanly, and restarts',
  { tags: scenarioTags('web-worker') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'web-worker');

    // 1. Worker boots off-thread and reports ready with self.name.
    await expect(screen.getByText('Ready · 2,400 items (catalog-worker)')).toBeVisible();

    // 2. Off-thread catalog search with Uint32Array payload + transferable Uint32Array reply.
    await screen.getByRole('textbox', 'Catalog query').fill('titanium');
    if (platform === 'android' && typeof device?.dismissKeyboard === 'function') {
      await device.dismissKeyboard();
    }
    await screen.getByRole('button', 'Search').tap();

    await expect(screen.getByText('Matches: 300 · Checksum: 5b6497ce')).toBeVisible();
    await expect(screen.getByText('Buckets: 100 · 100 · 100')).toBeVisible();
    await expect(screen.getByText('Titanium Dock M8')).toBeVisible();

    // 3. Off-thread 40,000-round hash computation.
    await screen.getByRole('button', 'Hash 40k').tap();
    await expect(screen.getByText('Digest: f06cedc4 (40,000 rounds)')).toBeVisible();

    // 4. Start an infinite tight loop in the worker and verify main-thread taps remain responsive.
    await screen.getByRole('button', 'Start loop').tap();
    await expect(screen.getByText('Crunching · long job active')).toBeVisible();

    await screen.getByRole('button', 'Main tap').tap();
    await screen.getByRole('button', 'Main tap').tap();
    await expect(screen.getByText('Main taps: 2')).toBeVisible();

    // 5. Terminate interrupts the tight loop immediately without hanging the UI.
    await screen.getByRole('button', 'Terminate').tap();
    await expect(screen.getByText('Terminated · worker stopped')).toBeVisible();

    // 6. Restart spawns a fresh worker that handles new queries accurately.
    await screen.getByRole('button', 'Restart').tap();
    await expect(screen.getByText('Ready · 2,400 items (catalog-worker)')).toBeVisible();

    await screen.getByRole('textbox', 'Catalog query').fill('studio lens');
    if (platform === 'android' && typeof device?.dismissKeyboard === 'function') {
      await device.dismissKeyboard();
    }
    await screen.getByRole('button', 'Search').tap();

    await expect(screen.getByText('Matches: 82 · Checksum: ce52062c')).toBeVisible();
    await expect(screen.getByText('Buckets: 31 · 32 · 19')).toBeVisible();
    await expect(screen.getByText('Studio Lens M19')).toBeVisible();
  },
);
