import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

test(
  'abort removes only the signal-bound listener from a mounted button',
  { tags: scenarioTags('mount-listener-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'mount-listener-react');
    const button = screen.getByRole('button', 'Count a tap');
    await expect(screen.getByText('Signal listener taps: 0 of 0')).toBeVisible();
    await button.tap();
    await expect(screen.getByText('Signal listener taps: 1 of 1')).toBeVisible();
    await button.tap();
    await expect(screen.getByText('Signal listener taps: 1 of 2')).toBeVisible();
  },
);
