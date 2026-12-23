import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectRows } from '../../support/keyed-move.ts';

// The rows of a List change their order while the user types in one of them. The List mounts the rows
// again, so the field is new and empty. With several fields on the screen the app must still answer:
// Android can give another field the focus when the old one leaves the window.

for (const id of ['keyed-list', 'keyed-list-react'] as const) {
  test(
    id + ' answers after its rows change their order while the user types',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const field = screen.getByRole('textbox', 'Note A');
      await field.tap();
      await field.pressSequentially('quiz');
      await expectRows(screen, 'CBA');
      await screen.getByRole('button', 'Count').tap();
      await expect(screen.getByTestId('state')).toHaveText('Order CBA count 1');
      for (const [row, text] of [
        ['A', 'one'],
        ['C', 'two'],
      ]) {
        const next = screen.getByRole('textbox', 'Note ' + row);
        await next.tap();
        await next.pressSequentially(text);
        await expect(next).toHaveValue(text);
      }
    },
  );
}
