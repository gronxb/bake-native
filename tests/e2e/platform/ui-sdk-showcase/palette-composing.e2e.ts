import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { COMPOSING_ENTERS, pressComposingEnter } from '../../support/composing-enter.ts';
import { only } from '../../support/platform.ts';

// examples/ui-sdk-showcase, the command palette in a browser: the Enter that ends a composed word
// leaves the palette as it is, and the next Enter runs the marked command.
for (const [id, renderer] of [
  ['ui-sdk-showcase', 'Octane'],
  ['ui-sdk-showcase-react', 'React'],
] as const) {
  test(
    renderer + ' UI SDK palette runs nothing on the Enter that ends a composed word',
    { tags: [...scenarioTags(id), 'input'], ...only(['web'], "sends a browser's keydown of a composed Enter") },
    async ({ app, platform, screen, browser }: Fixtures) => {
      await openScenario({ app, platform }, id);
      await screen.getByRole('button', 'Search commands').first().tap();
      const field = screen.getByRole('textbox', 'Search commands').first();
      await field.tap();
      await field.pressSequentially('checkout');
      const marked = screen.getByRole('option', 'Deploy checkout-api v413');
      const dialog = screen.getByText('Choose how traffic moves to the new version.').first();
      for (const enter of COMPOSING_ENTERS) {
        await pressComposingEnter(browser!, enter.isComposing);
        await expect(marked, `${enter.browser}: the palette stays open`).toBeSelected();
        await expect(dialog, `${enter.browser}: no command ran`).toHaveCount(0);
      }
      await field.press('Enter');
      await expect(dialog).toBeVisible();
    },
  );
}
