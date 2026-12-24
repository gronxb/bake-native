import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { iosAccessibility } from '../../support/ios-accessibility.ts';

// Who has the focus when a layer closes (#726), and that the page behind a modal is not reachable.
// A word that ends in "z" closes the first modal while the user types above it.
// The web and native follow the same rules:
// - If the focus is in a layer that stays open, it does not move.
// - A layer that closes with the focus inside gives it back to the control that opened it.

for (const id of ['layer-focus', 'layer-focus-react'] as const) {
  const tags = [...scenarioTags(id), 'a11y'];

  test(
    id + ' keeps the focus and the text of a field in a second modal when the first one closes',
    { tags },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByRole('button', 'Open first').tap();
      await screen.getByRole('button', 'Open second').tap();
      const field = screen.getByRole('textbox', 'Second note');
      await field.tap();
      await expect(field).toBeFocused();
      const state = screen.getByTestId('second-state');
      await expect(state).toHaveText(/^first open focus Second note blur \d+$/);
      const before = await state.textContent();
      // A real word: iOS marks a misspelled one, the next tap selects it, and the next letter replaces it.
      await field.pressSequentially('quiz');
      await expect(state).toHaveText(String(before).replace('open', 'closed'));
      await expect(field).toBeFocused();
      await field.pressSequentially('b');
      await expect(field).toHaveValue('quizb');
      await screen.getByRole('button', 'Close second').tap();
      await expect(screen.getByRole('button', 'Open first')).toBeVisible();
      await expect(screen.getByRole('button', 'Open second')).toHaveCount(0);
    },
  );

  test(
    id + ' gives the focus to the opener of a modal that closes with an overlay inside it',
    { tags },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByRole('button', 'Open first').tap();
      await screen.getByRole('button', 'Open inner').tap();
      const field = screen.getByRole('textbox', 'Inner note');
      await field.tap();
      await expect(screen.getByTestId('inner-state')).toHaveText('focus Inner note');
      await field.pressSequentially('quiz');
      await expect(field).toHaveCount(0);
      await expect(screen.getByTestId('page-state')).toHaveText('focus Open first');
    },
  );

  test(
    id + ' hides the page behind an open modal from assistive technology',
    { tags },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      // The accessibility tree itself: on the web a role locator also finds an inert button. On iOS XCUITest
      // lists the page behind a modal, which UIKit hides from VoiceOver, so there the app walks its views.
      const buttons = async () => {
        const tree = platform === 'ios' ? JSON.stringify(await iosAccessibility(device!)) : await screen.tree();
        return ['Behind', 'Open second'].filter((name) => tree.includes(name));
      };
      await expect.poll(buttons).toEqual(['Behind']);
      await screen.getByRole('button', 'Open first').tap();
      await expect.poll(buttons).toEqual(['Open second']);
      await screen.getByRole('button', 'Open inner').tap();
      const field = screen.getByRole('textbox', 'Inner note');
      await expect(field).toBeVisible();
      // An overlay above the modal does not hide the modal's button and does not show the page again.
      await expect.poll(buttons).toEqual(['Open second']);
      await field.tap();
      await field.pressSequentially('quiz');
      await expect.poll(buttons).toEqual(['Behind']);
    },
  );
}
