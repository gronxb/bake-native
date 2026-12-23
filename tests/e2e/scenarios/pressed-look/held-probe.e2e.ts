import { test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { hold } from '../../support/hold.ts';
test('held probe', { tags: scenarioTags('pressed-look-react') }, async ({ app, device, platform, screen }: Fixtures) => {
  await openScenario({ app, device, platform }, 'pressed-look-react');
  const names = ['transform', 'opacity', 'z-index', 'at once', 'later', 'touchable'];
  for (const where of ['page', 'scroll']) {
    for (const name of names) await screen.getByTestId(`${where} ${name}`).tap();
    console.log('PROBE', where, 'taps', await screen.getByTestId('held').textContent());
    for (const name of names) await hold(screen, platform, screen.getByTestId(`${where} ${name}`), 300);
    console.log('PROBE', where, 'taps then holds', await screen.getByTestId('held').textContent());
    await screen.getByTestId('held').tap();
  }
});
