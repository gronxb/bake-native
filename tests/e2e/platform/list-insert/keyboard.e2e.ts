import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// Issue 684: the soft keyboard stays open when a row comes in above the field the user types in.
for (const id of ['list-insert', 'list-insert-react'] as const) {
  test(
    `${id} with its own height keeps the soft keyboard open when a new row comes in`,
    {
      tags: scenarioTags(id),
      ...only(['ios', 'android'], 'reads whether the soft keyboard is shown'),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByRole('button', 'Own height').tap();
      await expect(screen.getByTestId('state')).toHaveText('Own order ABCDEF');
      await screen.getByRole('textbox', 'Note A').tap();
      const shown = () => device!.isKeyboardShown();
      await expect.poll(shown, { timeout: 15000 }).toBe(true);
      // A key of the soft keyboard on iOS and fill() on Android: typed text would bring another keyboard.
      if (platform === 'ios') await screen.getByLabel(/^z$/i).first().tap();
      else await screen.getByRole('textbox', 'Note A').fill('quiz');
      await expect(screen.getByTestId('state')).toHaveText('Own order NABCDEF');
      // The rows are counted 300 ms after the insert: a keyboard that closes has begun to by then.
      await expect(screen.getByTestId('seen')).toHaveText(/^rows /);
      await expect.poll(shown).toBe(true);
      await expect(screen.getByRole('textbox', 'Note A')).toBeFocused();
    },
  );
}
