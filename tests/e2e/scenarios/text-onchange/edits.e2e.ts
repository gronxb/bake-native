import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

for (const id of ['text-onchange', 'text-onchange-react'] as const) {
  test(
    id + ' delivers both change callbacks once per edit, independently of blur and Return',
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const field = screen.getByRole('textbox', 'Name');
      const area = screen.getByRole('textbox', 'Notes');
      const edits = screen.getByTestId('edits');
      const actions = screen.getByTestId('actions');
      await field.tap();
      await field.pressSequentially('ab');
      await expect(screen.getByTestId('field-mirror')).toHaveText('field: ab');
      await expect(edits).toHaveText('Edits/a/ab');
      await expect(actions).toHaveText('Blurs 0 sent -');

      await area.tap();
      await expect(actions).toHaveText('Blurs 1 sent -');
      await area.pressSequentially('xy');
      await expect(screen.getByTestId('area-mirror')).toHaveText('area: xy');
      await expect(edits).toHaveText('Edits/a/ab/x/xy');

      // A field with only onChange still reports edits. Return submits without repeating one.
      const send = screen.getByRole('textbox', 'Keyboard traits');
      await send.tap();
      await send.pressSequentially('c');
      await expect(edits).toHaveText('Edits/a/ab/x/xy/c');
      await send.press('Enter');
      await expect(actions).toHaveText('Blurs 1 sent c');
      await expect(edits).toHaveText('Edits/a/ab/x/xy/c');
    },
  );
}
