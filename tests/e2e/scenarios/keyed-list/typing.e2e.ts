import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectRows } from '../../support/keyed-move.ts';

// The rows of a List change their order while the user types in one of them. On the web the row keeps its
// field and the text. Only a native List with its own height still mounts the rows again, so there the field
// is new and empty. The second half of #684 ends that: then A holds exactly 'quiz' on every target.
// With several fields on the screen the app must still answer: Android can give another field the focus when
// the old one leaves the window.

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
      for (const { row, text, held } of [
        { row: 'A', text: 'one', held: ['', 'quiz'] },
        { row: 'C', text: 'two', held: [''] },
      ]) {
        const next = screen.getByRole('textbox', 'Note ' + row);
        await next.tap();
        const before = await next.inputValue();
        expect(held, `the text of row ${row} before typing`).toContain(before);
        await next.pressSequentially(text);
        await expect(next).toHaveValue(before + text);
      }
    },
  );
}
