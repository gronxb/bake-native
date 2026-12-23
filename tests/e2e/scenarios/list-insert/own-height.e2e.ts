import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// Issue 684, as insert.e2e.ts, for a List with a height of its own: a native list on a phone.
// The Korean text arrives as finished syllables here; a composition needs a Korean keyboard.
for (const id of ['list-insert', 'list-insert-react'] as const) {
  for (const text of ['quiz', '한글']) {
    for (const what of ['focus', 'text', 'rows'] as const) {
      test(
        `${id} with its own height keeps the ${what} when a new row comes in while the user types ${text}`,
        { tags: scenarioTags(id) },
        async ({ app, device, platform, screen }: Fixtures) => {
          await openScenario({ app, device, platform }, id);
          await screen.getByRole('button', 'Own height').tap();
          await expect(screen.getByTestId('state')).toHaveText('Own order ABCDEF');
          const field = screen.getByRole('textbox', 'Note A');
          await field.tap();
          await expect(field).toBeFocused();
          await field.pressSequentially(text);
          await expect(screen.getByTestId('state')).toHaveText('Own order NABCDEF');
          if (what === 'focus') await expect(field).toBeFocused();
          else if (what === 'text') await expect(field).toHaveValue(text);
          else await expect(screen.getByTestId('seen')).toHaveText('rows +1 -0');
        },
      );
    }
  }
}
