import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../scenarios.ts';
import { hostedOnly } from '../support/hosted-only.ts';

// Regression guard for System modules (Clipboard, Linking, Share):
// verifies native module calls return Promises across every target (catches macOS/desktop raw null return)
// and completes a Copy -> Paste clipboard roundtrip on native hosts.

test.describe('brownfield parity — system modules', { tags: ['parity', 'agent'] }, () => {
  test(
    'Octane System modules copies and reads clipboard text without module errors',
    { tags: scenarioTags('system-modules') },
    async ({ agent, app, device, platform, screen }: Fixtures) => {
      hostedOnly(platform, 'clipboard');
      await openScenario({ app, device, platform }, 'system-modules');
      await screen.getByText('Copy text', { exact: true }).waitFor();

      await agent.act('tap Copy text, then tap Paste text');

      await expect(screen.getByText(/copy ok:/i)).toBeVisible();
      await expect(screen.getByText(/paste ok:/i)).toBeVisible();
      await agent.assert(
        'The Copy text result line starts with "copy ok:" (for example "copy ok: null", "copy ok: undefined", or "copy ok: -"), the Paste text result line starts with "paste ok:", and the screen shows no uncaught error or TypeError',
        { agent: 'parity', vision: true },
      );
    },
  );

  test(
    'React System modules copies and reads clipboard text without module errors',
    { tags: scenarioTags('system-modules-react') },
    async ({ agent, app, device, platform, screen }: Fixtures) => {
      hostedOnly(platform, 'clipboard');
      await openScenario({ app, device, platform }, 'system-modules-react');
      await screen.getByText('Copy text', { exact: true }).waitFor();

      await agent.act('tap Copy text, then tap Paste text');

      await expect(screen.getByText(/copy ok:/i)).toBeVisible();
      await expect(screen.getByText(/paste ok:/i)).toBeVisible();
      await agent.assert(
        'The Copy text result line starts with "copy ok:" (for example "copy ok: null", "copy ok: undefined", or "copy ok: -"), the Paste text result line starts with "paste ok:", and the screen shows no uncaught error or blank state',
        { agent: 'parity', vision: true },
      );
    },
  );
});
