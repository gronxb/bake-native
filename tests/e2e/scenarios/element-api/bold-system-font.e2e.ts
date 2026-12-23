import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// Throwaway (#564): the screen measures itself and says PASS, FAIL with the widths, or SETUP.
test(
  'a system font inside a bundle font keeps the weight around it',
  { tags: scenarioTags('element-api') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'element-api');
    await expect(screen.getByTestId('verdict')).toHaveText('PASS');
  },
);
