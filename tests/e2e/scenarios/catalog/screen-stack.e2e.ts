import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';

async function openCoast(screen: Fixtures['screen'], platform: Fixtures['platform']) {
  await (platform === 'ios' ? screen.getByTestId('coast') : screen.getByText('Open coast')).tap();
  // During UIKit's zoom the transition snapshot and the destination can both be in the accessibility tree.
  await expect(screen.getByText('Photo library')).toBeHidden();
  await expect(screen.getByText('Photo coast')).toHaveCount(1);
  await expect(screen.getByText('Photo coast')).toBeVisible();
}

test(
  'zoom and return preserve both screen-local state and shared favorites',
  { tags: scenarioTags('screen-stack') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'screen-stack');
    await expect(screen.getByText('Favorites 0')).toBeVisible();
    for (const n of [1, 2]) {
      const library = await screen.getByText('Photo library').boundingBox();
      await openCoast(screen, platform);
      if (platform === 'ios') {
        // The zoom must land in the same viewport, below the navigation bar.
        const photo = await screen.getByTestId('full').boundingBox();
        expect(photo!.y).toBeGreaterThanOrEqual(library!.y - 28);
        expect(photo!.x).toBeCloseTo(library!.x, 0);
        expect(photo!.width).toBeCloseTo(library!.width, 0);
      }
      await screen.getByText('Save and go back').tap();
      await expect(screen.getByText('Opened ' + n + ' times')).toBeVisible();
      await expect(screen.getByText('Favorites ' + n)).toBeVisible();
      await expect(screen.getByText('Photo coast')).toBeHidden();
    }
  },
);

test(
  'opening the same photo twice keeps the first visit mounted underneath the second',
  { tags: scenarioTags('screen-stack') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'screen-stack');
    await openCoast(screen, platform);
    await screen.getByText('Open again (0)').tap();
    await expect(screen.getByText('Open again (1)')).toBeHidden();
    await expect(screen.getByText('Open again (0)')).toBeVisible();
    if (platform === 'android') await device.back();
    else if (platform === 'ios') await screen.getByRole('button', { name: 'Back' }).tap();
    else await screen.getByRole('button', { name: 'Save and go back' }).tap();
    await expect(screen.getByText('Open again (1)')).toBeVisible();
    await screen.getByText('Save and go back').tap();
    await expect(screen.getByText('Opened 1 times')).toBeVisible();
    // The system back of a phone leaves without saving. The web and the desktop host have none, so
    // the second visit closed with its own button, which saves as well.
    await expect(screen.getByText(isMobile(platform) ? 'Favorites 1' : 'Favorites 2')).toBeVisible();
  },
);

test(
  'a screen with a hidden header opens, shows more and closes with its own button',
  { tags: scenarioTags('screen-stack') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'screen-stack');
    await screen.getByText('Notes', { exact: true }).tap();
    for (const closed of [1, 2]) {
      await screen.getByText('Open the sketch', { exact: true }).tap();
      await expect(screen.getByText('Sketch without a bar', { exact: true })).toBeVisible();
      await expect(screen.getByTestId('colors'), 'a new sketch starts without them').toHaveCount(0);
      await screen.getByText('Show the colors', { exact: true }).tap();
      await expect(screen.getByText('Red', { exact: true })).toBeVisible();
      await screen.getByText('Close sketch', { exact: true }).tap();
      await expect(screen.getByText(`Notes closed ${closed}`, { exact: true })).toBeVisible();
      await expect(screen.getByText('Sketch without a bar', { exact: true })).toBeHidden();
    }
  },
);
