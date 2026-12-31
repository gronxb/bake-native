import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { ariaRole } from '../../support/platform.ts';

// examples/ui-sdk-showcase, the command palette: Enter (the return key of a phone) runs the marked
// command once. The command here opens a dialog, which takes the focus. In a browser the rest of the
// same key once clicked the dialog's first button and closed it again, so the dialog has to stay.
for (const [id, renderer] of [
  ['ui-sdk-showcase', 'Octane'],
  ['ui-sdk-showcase-react', 'React'],
] as const) {
  test(
    renderer + ' UI SDK palette runs the marked command once on Enter',
    { tags: [...scenarioTags(id), 'input'], timeout: 120000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const opener = screen.getByRole('button', 'Search commands').first();
      await screen.scrollUntilVisible(opener, { direction: 'up' });
      await opener.tap();
      const field = screen.getByRole('textbox', 'Search commands').first();
      await field.tap();
      // Two commands match: "Deploy checkout-api v413", the marked one, and "Open checkout-api".
      await field.pressSequentially('checkout');
      await expect(field).toHaveValue('checkout');
      const marked = screen.getByRole(
        ariaRole(platform, 'option', 'button', 'text') as 'option',
        'Deploy checkout-api v413',
      );
      await expect(marked).toBeSelected();

      await field.press('Enter');
      const dialog = screen.getByText('Choose how traffic moves to the new version.').first();
      await dialog.waitFor();
      // Five equal reads, a second: a dialog that closes again fails here.
      await atRest(dialog, 8000, 5);
      await expect(dialog, 'the dialog of the command stays open').toBeVisible();
      await expect(field, 'the palette is closed').toHaveCount(0);
    },
  );
}
