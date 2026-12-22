import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { cssBox, cssScale } from '../../support/css-box.ts';

// tests/web-crypto: crypto.randomUUID() returns RFC 4122 version 4 UUIDs and
// crypto.getRandomValues() fills integer arrays from the OS random source, with the web's errors
// (QuotaExceededError above 65536 bytes, TypeMismatchError for a float array, TypeError for a
// non-view), as in Chromium. Before the native runtime had them, `crypto` failed the native build
// (global-crypto), so the fixture did not build for a native target.

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test(
  'crypto.randomUUID and crypto.getRandomValues give random values and the web errors',
  { tags: scenarioTags('web-crypto') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'web-crypto');
    const status = screen.getByText('Not generated');
    const generate = screen.getByRole('button', 'Generate');
    await expect(status).toBeVisible();
    // Verify scoped <style> rules reach imported Octane primitives (<View class="page"> gap: 12px
    // and <Pressable class="action"> padding: 12px + 1px border -> ~44px tall vs ~18-22px unstyled).
    const scale = await cssScale(platform, device);
    const buttonBox = cssBox((await generate.boundingBox())!, scale);
    const statusBox = cssBox((await status.boundingBox())!, scale);
    expect(buttonBox.height).toBeGreaterThanOrEqual(36);
    expect(statusBox.y - (buttonBox.y + buttonBox.height)).toBeGreaterThanOrEqual(8);
    await generate.tap();
    await expect(screen.getByText(UUID_V4)).toBeVisible();
    await expect(screen.getByText('200 v4, 200 unique')).toBeVisible();
    // 64 random 32-bit words: a repeat is a 1 in 10^6 event.
    await expect(screen.getByText('64 distinct words')).toBeVisible();
    await expect(screen.getByText('guards 0000')).toBeVisible();
    await expect(screen.getByText('none QuotaExceededError TypeMismatchError TypeError')).toBeVisible();
  },
);
