import { test } from 'e2e';
import { type Fixtures, scenarioTags } from '../../scenarios.ts';
import { MODULE_PATTERNS, verifyModule } from '../../support/registry-modules/helpers.ts';

// Storage & cryptography registry modules: crypto and sqlite.

test.describe('registry modules — storage and crypto', { tags: scenarioTags('registry-modules') }, () => {
  test('Crypto verifies SHA-256, HMAC, random bytes, and UUID generation', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'crypto', MODULE_PATTERNS.crypto);
  });

  test('SQLite executes CRUD, batch transactions, and close (or reports E_UNAVAILABLE)', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'sqlite', MODULE_PATTERNS.sqlite);
  });
});
