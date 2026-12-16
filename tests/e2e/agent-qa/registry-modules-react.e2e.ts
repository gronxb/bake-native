import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../scenarios.ts';

// Regression guard for react/registry-modules:
// catches React 19 root unmounting into a blank white screen when an optional native module
// (such as AppInfo) is not linked on the host during mount effects.

test.describe('brownfield parity — react registry modules', { tags: ['parity', 'agent'] }, () => {
  test(
    'React Registry modules stays hydrated and interactive instead of rendering blank',
    { tags: scenarioTags('registry-modules-react') },
    async ({ agent, app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'registry-modules-react');
      await screen.getByText('Run all 20 modules', { exact: true }).waitFor();

      await expect(screen.getByText('Run all 20 modules', { exact: true })).toBeVisible();
      await expect(screen.getByText('System (7)', { exact: true })).toBeVisible();
      await expect(screen.getByText('AppInfo', { exact: true })).toBeVisible();
      await agent.assert(
        'The screen is not blank; it displays the "Registry modules" title, the "Run all 20 modules" button, and visible native module test cards',
        { agent: 'parity', vision: true },
      );
    },
  );
});
