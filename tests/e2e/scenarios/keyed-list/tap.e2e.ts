import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectRows } from '../../support/keyed-move.ts';

// As typing.e2e.ts, but a tap starts the new order. The test types nothing before it: a hardware key and
// `adb shell input` end Android's touch mode, and an endless exchange of focus and blur (#638) needs it.

for (const id of ['keyed-list', 'keyed-list-react'] as const) {
  test(
    id + ' answers after its rows change their order when the user taps a field',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByRole('button', 'Tap: turn').tap();
      await screen.getByRole('textbox', 'Note A').tap();
      await expectRows(screen, 'CBA');
      await screen.getByRole('button', 'Count').tap();
      await expect(screen.getByTestId('state')).toHaveText('Order CBA count 1');
      const next = screen.getByRole('textbox', 'Note C');
      await next.tap();
      await next.pressSequentially('two');
      await expect(next).toHaveValue('two');
    },
  );
}
