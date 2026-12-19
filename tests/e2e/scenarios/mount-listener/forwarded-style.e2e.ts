import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

test(
  'a forwarded inline style overrides the button border and updates its height',
  { tags: scenarioTags('mount-listener-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'mount-listener-react');
    const button = screen.getByRole('button', 'Measure style');
    await expect(screen.getByText('Forwarded pending')).toBeVisible();
    await button.tap();
    // Flex fills 240px. The inline zero border leaves 240 - 2 * 16px for the label.
    await expect(screen.getByText('Forwarded 240/44/208')).toBeVisible();
    await button.tap();
    await expect(screen.getByText('Forwarded 240/52/208')).toBeVisible();
  },
);
