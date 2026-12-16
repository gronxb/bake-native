import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../scenarios.ts';

// Regression guard for Universal UI (<Host> + SwiftUI/Compose/Web controls):
// catches the iOS BakeSwiftUIHostView vertical sizing regression where <Host> collapsed to 0 height,
// shifting top controls behind the status bar/navigation bar and hiding children from accessibility.

async function expectBelowAndroidHeader(screen: Screen) {
  const header = await screen.getByTestId('android:id/action_bar').boundingBox();
  if (!header) throw new Error('Missing Android action bar');
  const controls = [
    screen.getByText('Settings', { exact: true }),
    ...['Save', 'Share', 'Later'].map((label) => screen.getByRole('button', label)),
    screen.getByText('Pressed 1 times', { exact: true }),
  ];
  for (const control of controls) {
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    expect(box?.y).toBeGreaterThanOrEqual(header.y + header.height);
  }
}

test.describe('brownfield parity — universal UI', { tags: ['parity', 'agent'] }, () => {
  test(
    'Octane Universal UI lays out top controls below the header and counts Save presses',
    { tags: scenarioTags('universal-ui') },
    async ({ agent, app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'universal-ui');
      await screen.getByText('Settings', { exact: true }).waitFor();

      await agent.act('tap the Save button once');

      await expect(screen.getByText('Pressed 1 times', { exact: true })).toBeVisible();
      if (platform === 'android') return expectBelowAndroidHeader(screen);
      await agent.assert(
        'The Settings heading, Save/Share/Later buttons, and "Pressed 1 times" counter are all cleanly visible below the navigation bar without overlapping the status bar or back button',
        { agent: 'parity', vision: true },
      );
    },
  );

  test(
    'React Universal UI lays out top controls below the header and counts Save presses',
    { tags: scenarioTags('universal-ui-react') },
    async ({ agent, app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'universal-ui-react');
      await screen.getByText('Settings', { exact: true }).waitFor();

      await agent.act('tap the Save button once');

      await expect(screen.getByText('Pressed 1 times', { exact: true })).toBeVisible();
      if (platform === 'android') return expectBelowAndroidHeader(screen);
      await agent.assert(
        'The Settings heading, Save/Share/Later buttons, and "Pressed 1 times" counter are cleanly visible below the navigation bar without clipping or overlapping system chrome',
        { agent: 'parity', vision: true },
      );
    },
  );
});
