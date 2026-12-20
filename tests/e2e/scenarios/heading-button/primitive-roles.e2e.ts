import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { iosAccessibility } from '../../support/ios-accessibility.ts';

test(
  'primitive roles and heading level match Chromium without author roles',
  // The catalog category already supplies the a11y tag.
  { tags: scenarioTags('heading-button') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'heading-button');
    if (platform === 'ios') {
      await expect(device!.locator('role=text label="Shipping"')).toBeVisible();
      await expect(device!.locator('role=collection')).toBeVisible();
      const nodes = await iosAccessibility(device!);
      const headings = nodes.filter(
        (n) => n.kind === 'element' && n.label === 'Shipping' && n.traits.includes('header'),
      );
      expect(headings.map((n) => n.level)).toEqual([1]);
      expect(nodes.filter((n) => n.containerType === 'list').length).toBe(1);
    } else {
      await expect(screen.getByRole('heading', 'Shipping', { level: 1 })).toBeVisible();
      await expect(screen.getByRole('list')).toBeVisible();
    }
    await expect(screen.getByRole('button', 'What is your return policy?')).toBeVisible();
    await expect(screen.getByRole('textbox', 'Postal code')).toBeVisible();
    await expect(screen.getByRole('switch', 'Delivery alerts')).toBeVisible();
    await expect(screen.getByRole('image', 'Shipping zone')).toBeVisible();
  },
);
