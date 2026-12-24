import { expect, test } from 'e2e';
import { iosAccessibility } from '../../support/ios-accessibility.ts';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { keyboardTop } from '../../support/keyboard/frame.ts';
import { isMobile } from '../../support/platform.ts';

// Who has the focus when a layer opens (#643) or closes (#726), and that the page behind a modal is not reachable.
// A word that ends in "z" closes the first modal while the user types above it.
// The web and native follow the same rules:
// - If the focus is in a layer that stays open, it does not move.
// - A layer that closes with the focus inside gives it back to the control that opened it.

for (const id of ['layer-focus', 'layer-focus-react'] as const) {
  const tags = [...scenarioTags(id), 'a11y'];

  // The core gives the first control the focus in the commit that opens the modal. On Android the modal then
  // moves to a window of its own, and the field once lost the focus there and opened no keyboard. The
  // focus and the keyboard are read before the first letter, because typing can focus a field by itself.
  for (const [how, openers, name, state] of [
    ['with autoFocus', ['Open memo'], 'Memo', 'memo-state'],
    ['that is the first control of the first modal', ['Open plain'], 'Plain note', 'plain-state'],
    ['that is the first control of a sheet', ['Open sheet'], 'Sheet note', 'sheet-state'],
    ['that is the first control of a second modal', ['Open first', 'Open second'], 'Second note', 'second-state'],
  ] as const) {
    test(
      id + ' opens a layer ready to type in a field ' + how,
      { tags: [...tags, 'input'] },
      async ({ app, device, platform, screen }: Fixtures) => {
        await openScenario({ app, device, platform }, id);
        for (const opener of openers) await screen.getByRole('button', opener).tap();
        const field = screen.getByRole('textbox', name);
        await expect(field).toBeFocused();
        if (isMobile(platform))
          await expect
            .poll(() => device!.isKeyboardShown(), { timeout: 15000, message: 'the soft keyboard is up' })
            .toBe(true);
        // The blur of the second modal's button counts too, so only the memo tells the number.
        const kept = name === 'Memo' ? /^focus Memo blur 0$/ : new RegExp(`focus ${name}`);
        await expect(screen.getByTestId(state)).toHaveText(kept);
        if (isMobile(platform)) {
          const box = await field.boundingBox().catch(String);
          const top = await keyboardTop(device!).catch(String);
          console.log('SHEET-FRAMES', id, name, JSON.stringify({ field: box, keyboardTop: top }));
        }
        await field.pressSequentially('hello');
        await expect(field).toHaveValue('hello');
        await expect(screen.getByTestId(state)).toHaveText(kept);
      },
    );
  }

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
