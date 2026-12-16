import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../scenarios.ts';

// Agent-verified cross-platform behavioral & visual parity flows across core Brownfield screens:
// Starter app, Element APIs, Intl formatting, and embedded Order and Home screens.

test.describe('brownfield parity — agent QA flows', { tags: ['parity', 'agent'] }, () => {
  test(
    'Starter app switches cleanly to the Todo tab',
    { tags: scenarioTags('starter-app') },
    async ({ agent, app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'starter-app');
      await screen.getByText('BakeNative', { exact: true }).waitFor();

      await agent.act('switch to the Todo tab');

      await expect(screen.getByText('Tasks', { exact: true })).toBeVisible();
      await agent.assert(
        'Todo is active in the Demos control, with the Tasks heading and New task input below it. Judge the tab by the Demos control and its content.',
        {
          agent: 'parity',
          vision: true,
        },
      );
    },
  );

  test(
    'Element APIs dialog opens, traps focus, and returns focus on close',
    { tags: [...scenarioTags('element-api-react'), 'a11y'] },
    async ({ agent, app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'element-api-react');
      await screen.getByText('Open dialog', { exact: true }).waitFor();

      await agent.act('open the dialog using Open dialog, then close it with Cancel');

      await expect(screen.getByText('dialog unmounted after exit, focus: open-dialog', { exact: true })).toBeVisible();
      await agent.assert(
        'The modal dialog is closed and the status line reads "dialog unmounted after exit, focus: open-dialog"',
        { agent: 'parity', vision: true },
      );
    },
  );

  test(
    'Intl formatting produces locale-accurate dates, numbers, and Turkish uppercase without missing Intl errors',
    { tags: scenarioTags('intl-format') },
    async ({ agent, app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'intl-format');
      await screen.getByText(/date-short =/).waitFor();

      await expect(screen.getByText(/date-ko = 2026년 12월 5일 토요일/)).toBeVisible();
      await expect(screen.getByText(/^num-eur = 1\.234\.567,89[\u00a0 ]€$/)).toBeVisible();
      await expect(screen.getByText(/sort-numeric = 1 9 10/)).toBeVisible();
      await expect(screen.getByText(/upper-tr = İ/)).toBeVisible();
      await agent.assert(
        'All Intl lines show formatted dates, currencies, and sorted lists without errors or missing ICU provider messages',
        { agent: 'parity', vision: true },
      );
    },
  );

  test(
    'Embedded Order screen bridges native Express delivery and JS tip updates both ways',
    { tags: scenarioTags('order-embed-react'), platforms: ['ios', 'android'] },
    async ({ agent, app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, 'order-embed-react');
      await screen.getByText('Express', { exact: true }).waitFor();

      await agent.act('select Express delivery speed and then tap the $2 tip button');

      const summary = platform === 'ios' ? screen.getByTestId('order-summary') : screen.getByText(/incl\. \$2 tip/);
      const total = platform === 'ios' ? 'Order #4821 · 3 items · $20.80 incl. $2 tip' : '$40.40 (incl. $2 tip)';
      await expect(summary).toHaveText(total);
      if (platform === 'android') {
        await expect(screen.getByRole('button', 'Express')).toBeSelected();
        await expect(screen.getByText('Arriving 1:55 PM', { exact: true })).toBeVisible();
      }
      await agent.assert(
        'Express is selected, the embedded card shows Arriving 1:55 PM, and the native order summary visibly includes the full $2 tip without truncation',
        { agent: 'parity', vision: true },
      );
    },
  );

  test(
    'Embedded Home shows the selected month bar in the native greeting',
    { tags: scenarioTags('home-embed'), platforms: ['ios', 'android'] },
    async ({ agent, device, platform, screen }: Fixtures) => {
      await openScenario({ device, platform }, 'home-embed');
      await screen.getByText('this week', { exact: true }).waitFor();

      if (platform === 'android') {
        // Compose exposes a radio button covering the Month text node.
        const month = await screen.getByText('Month', { exact: true }).boundingBox();
        await screen.tapAt({ x: month.x + month.width / 2, y: month.y + month.height / 2 });
      } else {
        await agent.act('Select Month in the native range picker');
      }
      await screen.getByText('this month', { exact: true }).waitFor();
      await agent.act('Tap the second bar (W2) in the steps chart');

      await expect(screen.getByText('52,900', { exact: true })).toBeVisible();
      await expect(screen.getByText('W2 · 52,900 steps', { exact: true })).toBeVisible();
    },
  );
});
