import { expect, test } from 'e2e';
import { openScenario, scenarioTags } from '../scenarios';

test(
  'Studio board moves a project between review and shipped',
  {
    tags: [...scenarioTags('react-shadcn-base'), 'a11y'],
    timeout: 120000,
  },
  async ({ app, device, platform, screen }) => {
    await openScenario({ app, device, platform }, 'react-shadcn-base');
    const button = (name: string) => screen.getByRole('button', name);
    const bloom = button('Bloom identity');
    const orbit = button('Orbit player');
    await expect(screen.getByText('2 of 4 shipped')).toBeVisible();
    await button('In review').tap();
    await expect(button('Tide series')).not.toBeVisible();
    await bloom.tap();
    await expect(screen.getByText('Studio notes')).toBeVisible();
    await button('Ship project').tap();
    await expect(screen.getByText('3 of 4 shipped')).toBeVisible();
    await expect(orbit).toBeVisible();
    await expect(bloom).not.toBeVisible();
    await button('Shipped').tap();
    await expect(orbit).not.toBeVisible();
    await bloom.tap();
    await button('Return to review').tap();
    await expect(screen.getByText('2 of 4 shipped')).toBeVisible();
    await expect(bloom).not.toBeVisible();
    await button('In review').tap();
    await expect(bloom).toBeVisible();
  },
);

test(
  'Studio notes close without changing the review queue',
  {
    tags: scenarioTags('react-shadcn-base'),
    timeout: 120000,
  },
  async ({ app, device, platform, screen }) => {
    await openScenario({ app, device, platform }, 'react-shadcn-base');
    await screen.getByRole('button', 'In review').tap();
    await screen.getByRole('button', 'Orbit player').tap();
    await expect(screen.getByText('Theo')).toBeVisible();
    await screen.getByRole('button', 'Back to projects').tap();
    await expect(screen.getByRole('button', 'Orbit player')).toBeVisible();
    await expect(screen.getByRole('button', 'Tide series')).not.toBeVisible();
    await expect(screen.getByText('2 of 4 shipped')).toBeVisible();
  },
);
