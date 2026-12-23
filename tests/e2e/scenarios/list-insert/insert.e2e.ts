import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// Issue 684: one new row at the top of a List while the user types in the first row. Each promise is a
// test of its own, so one that fails does not hide the next.
for (const id of ['list-insert', 'list-insert-react'] as const) {
  for (const what of ['focus', 'text', 'rows'] as const) {
    test(
      `${id} keeps the ${what} when a new row comes in at the top while the user types`,
      { tags: scenarioTags(id) },
      async ({ app, device, platform, screen }: Fixtures) => {
        await openScenario({ app, device, platform }, id);
        const field = screen.getByRole('textbox', 'Note A');
        await field.tap();
        await expect(field).toBeFocused();
        await field.pressSequentially('quiz');
        await expect(screen.getByTestId('state')).toHaveText('Order NABCDEF');
        await expect
          .poll(async () => {
            const top = async (row: string) => (await screen.getByTestId('row-' + row).boundingBox()).y;
            return (await top('N')) < (await top('A')) && (await top('A')) < (await top('B'));
          })
          .toBe(true);
        if (what === 'focus') await expect(field).toBeFocused();
        else if (what === 'text') await expect(field).toHaveValue('quiz');
        else await expect(screen.getByTestId('seen')).toHaveText('rows +1 -0');
      },
    );
  }
}
