import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

for (const renderer of ['Octane', 'React']) {
  const orderEmbed = renderer === 'React' ? 'order-embed-react' : 'order-embed';
  test(
    renderer + ' order opens the native host and updates its total when the tip changes',
    {
      tags: scenarioTags(orderEmbed),
      ...only(['ios', 'android'], 'drives the native order screen of the Brownfield host around the embedded view'),
    },
    async ({ device, platform, screen }: Fixtures) => {
      await openScenario({ device, platform }, orderEmbed);
      const express = screen.getByRole(platform === 'ios' ? 'tab' : 'button', 'Express');
      await express.tap();
      await expect(express).toBeSelected();
      await screen.getByRole('button', '$2').tap();
      const summary = platform === 'ios' ? screen.getByTestId('order-summary') : screen.getByText(/incl\. \$2 tip/);
      await expect(summary).toHaveText(
        platform === 'ios' ? 'Order #4821 · 3 items · $20.80 incl. $2 tip' : '$40.40 (incl. $2 tip)',
      );
    },
  );
}

test(
  'Native gallery preserves the selected photo through info and back navigation',
  {
    tags: scenarioTags('gallery'),
    ...only(['ios', 'android'], 'opens the photo library route of the embedded bundle from the native Brownfield host'),
  },
  async ({ device, platform, screen }: Fixtures) => {
    await openScenario({ device, platform }, 'gallery');
    const coast = screen.getByRole('button', 'Blue Coast');
    await expect(screen.getByText('9 Photos', { exact: true })).toBeVisible();
    await coast.tap();
    await screen.getByRole('button', 'Photo info').tap();
    await expect(screen.getByText('Photo information', { exact: true })).toBeVisible();
    await expect(screen.getByText('Blue Coast', { exact: true }).first()).toBeVisible();
    await screen.getByRole('button', 'Back to photo').tap();
    await expect(screen.getByTestId('expanded-photo')).toBeVisible();
    await screen.getByRole('button', 'Back to library').tap();
    await expect(coast).toBeVisible();
  },
);

test(
  'Swiping left on a gallery tile opens that photo and returns to the grid',
  {
    tags: scenarioTags('gallery'),
    ...only(
      ['ios', 'android'],
      'swipes a tile of the photo library inside the native Brownfield host and leaves with its back navigation',
    ),
  },
  async ({ device, platform, screen }: Fixtures) => {
    await openScenario({ device, platform }, 'gallery');
    const tile = screen.getByRole('button', 'Across the Water');
    await expect(tile).toBeVisible();
    const { x, y, width, height } = await tile.boundingBox();
    const row = y + height / 2;
    await screen.swipe({
      from: { x: x + width * 0.9, y: row },
      to: { x: x + width * 0.1, y: row },
      duration: 200,
    });
    await expect(screen.getByRole('image', 'Across the Water')).toBeVisible();
    if (platform === 'android') await device.back();
    else await screen.getByRole('button', 'Back to library').tap();
    await expect(tile).toBeVisible();
  },
);

test(
  'Picking and clearing a chart bar updates the native activity header',
  {
    tags: scenarioTags('home-embed'),
    ...only(['ios', 'android'], 'reads the native activity header of the Brownfield host above the embedded chart'),
  },
  async ({ device, platform, screen }: Fixtures) => {
    await openScenario({ device, platform }, 'home-embed');
    const bar = screen.getByRole('button', 'Tue 8400');
    const initial = platform === 'ios' ? 'Tuesday · 6,200 steps so far' : 'Today · 8,420 steps';
    await expect(screen.getByText(initial, { exact: true })).toBeVisible();
    await bar.tap();
    await expect(screen.getByText('Tue · 8,400 steps', { exact: true })).toBeVisible();
    await bar.tap();
    await expect(screen.getByText(initial, { exact: true })).toBeVisible();
  },
);
