import { test } from 'e2e';
import { type Fixtures, scenarioTags } from '../../scenarios.ts';
import { MODULE_PATTERNS, verifyModule } from '../../support/registry-modules/helpers.ts';

// Native primitive registry modules: permissions, activity-result, file-system, and lifecycle.

test.describe('registry modules — primitives', { tags: scenarioTags('registry-modules') }, () => {
  test('Permissions reports camera status and canAskAgain', async ({ app, device, platform, screen }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'permissions', MODULE_PATTERNS.permissions);
  });

  test('ActivityResult validates all 4 picker/contract argument guards', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'activity-result', MODULE_PATTERNS['activity-result']);
  });

  test('FileSystem performs CRUD, directory operations, and error handling', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'file-system', MODULE_PATTERNS['file-system']);
  });

  test('Lifecycle reports current app state and subscription cleanup', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'lifecycle', MODULE_PATTERNS.lifecycle);
  });
});
