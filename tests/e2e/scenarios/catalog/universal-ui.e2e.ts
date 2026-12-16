import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// Universal UI (examples/ui, both renderers): what a control does on each host. Visual parity of
// the same screen lives in brownfield-parity/universal-ui.e2e.ts.

for (const id of ['universal-ui', 'universal-ui-react'] as const) {
  test(
    `${id}: Enter in the Display name field runs onSubmitEditing`,
    { tags: [...scenarioTags(id), 'input'] },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByRole('button', 'Edit name').tap();
      const field = screen.getByRole('textbox', 'Display name');
      await field.tap();
      // agent-device types through its own keyboard, which commits each letter, so this does not
      // reach Android's composing case (keydown as `Process`); primitives.native.test.ts covers
      // the native submit event it relies on.
      await field.pressSequentially('a');
      await field.press('Enter');
      // onSubmitEditing closes the sheet.
      await expect(field).not.toBeVisible();
    },
  );
}
