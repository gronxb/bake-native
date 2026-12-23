import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectRows } from '../../support/keyed-move.ts';

// The row of the focused field moves to the end while the user types (#550). The field keeps focus
// and keyboard, the next keys reach it, and the app hears no blur. On the web Octane moves the row
// with moveBefore; react-dom uses insertBefore, and gives the focus back at the end of its commit.

for (const id of ['keyed-move', 'keyed-move-react'] as const) {
  test(
    id + ' keeps the focus in a field whose row moves',
    { tags: [...scenarioTags(id), 'a11y'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const field = screen.getByRole('textbox', 'Note A');
      await field.tap();
      await expect(screen.getByTestId('state')).toHaveText('Order ABC focus 1 blur 0');
      // A real word: iOS marks a misspelled one, the next tap selects it, and the next letter replaces it.
      await field.pressSequentially('quiz');
      await expectRows(screen, 'BCA');
      await expect(field).toBeFocused();
      await field.pressSequentially('b');
      await expect(field).toHaveValue('quizb');
      await expect(screen.getByTestId('state')).toHaveText('Order BCA focus 1 blur 0');
    },
  );
}
