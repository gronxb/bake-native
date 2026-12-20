import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

test(
  'primitive roles and heading level match Chromium without author roles',
  // The catalog category already supplies the a11y tag.
  { tags: scenarioTags('heading-button') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'heading-button');
    await expect(screen.getByRole('heading', 'Shipping', { level: 1 })).toBeVisible();
    await expect(screen.getByRole('button', 'What is your return policy?')).toBeVisible();
    await expect(screen.getByRole('textbox', 'Postal code')).toBeVisible();
    await expect(screen.getByRole('switch', 'Delivery alerts')).toBeVisible();
    await expect(screen.getByRole('image', 'Shipping zone')).toBeVisible();
    await expect(screen.getByRole('list')).toBeVisible();
  },
);
