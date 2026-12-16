import { test } from 'e2e';
import { type Fixtures, scenarioTags } from '../../scenarios.ts';
import { MODULE_PATTERNS, verifyModule } from '../../support/registry-modules/helpers.ts';

// Device & hardware registry modules: biometrics, network, notifications, location, audio, and screen-utils.

test.describe('registry modules — device', { tags: scenarioTags('registry-modules') }, () => {
  test('Biometrics reports hardware availability, types, and argument validation', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'biometrics', MODULE_PATTERNS.biometrics);
  });

  test('Network reports connectivity state and connection type', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'network', MODULE_PATTERNS.network);
  });

  test('Notifications validates schedule guards and lists pending notifications', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'notifications', MODULE_PATTERNS.notifications);
  });

  test('Location reports services enabled state and validates arguments', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'location', MODULE_PATTERNS.location);
  });

  test('Audio checks loaded state, validates arguments, and handles unload', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'audio', MODULE_PATTERNS.audio);
  });

  test('ScreenUtils reports orientation and validates brightness/orientation arguments', async ({
    app,
    device,
    platform,
    screen,
  }: Fixtures) => {
    await verifyModule({ app, device, platform, screen }, 'screen-utils', MODULE_PATTERNS['screen-utils']);
  });
});
