import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectRows } from '../../support/keyed-move.ts';

// For the question of #623, not for main: does a field in a List keep its focus and its text when the
// rows of the List change their order while the user types? In Chromium a moved row can (moveBefore).

for (const id of ['keyed-list', 'keyed-list-react'] as const) {
  for (const what of ['focus', 'text'] as const) {
    test(
      `${id} keeps the ${what} of a field in a List whose rows change their order`,
      { tags: scenarioTags(id) },
      async ({ app, device, platform, screen }: Fixtures) => {
        await openScenario({ app, device, platform }, id);
        const field = screen.getByRole('textbox', 'Note A');
        await field.tap();
        await expect(field).toBeFocused();
        await field.pressSequentially('quiz');
        await expectRows(screen, 'CBA');
        if (what === 'focus') await expect(field).toBeFocused();
        else await expect(field).toHaveValue('quiz');
      },
    );
  }
}
