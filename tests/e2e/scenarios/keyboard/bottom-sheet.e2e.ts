import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { expectRaisedOverlay, overlayPosition } from '../../support/keyboard/overlay.ts';
import { isMobile } from '../../support/platform.ts';

// The sheet's first control is a text field. On Android, the web and the desktop the sheet opens with the focus in
// it, and on Android the keyboard is up without a tap, with the sheet above it. iOS has a gap in the SwiftUI sheet
// wrapper (#702): a sheet inside a `Host` is SwiftUI's own there, and nothing gives its first field the focus.
for (const id of ['universal-ui', 'universal-ui-react'] as const) {
  test(
    `${id}: BottomSheet lifts the name field and Done above the keyboard and restores on reopen`,
    { tags: [...scenarioTags(id), 'input', 'a11y'], timeout: 180000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const edit = screen.getByRole('button', 'Edit name');
      const field = screen.getByRole('textbox', 'Display name');
      const done = screen.getByRole('button', 'Done');
      const keyboard = (shown: boolean, message: string) =>
        expect.poll(() => device!.isKeyboardShown(), { timeout: 15000, message }).toBe(shown);
      // The sheet rides with the keyboard: read its place once it has stopped.
      const position = async () => {
        await atRest(field);
        return overlayPosition(field, done);
      };
      const putKeyboardAway = async () => {
        await device!.dismissKeyboard();
        await keyboard(false, 'the keyboard is put away');
        await expect(done).toBeVisible();
      };
      await edit.tap();
      await expect(field).toHaveValue('Ada', { timeout: 15000 });
      let raised: Awaited<ReturnType<typeof position>> | undefined;
      if (platform === 'android') {
        await keyboard(true, 'the sheet opened: the keyboard is up without a tap');
        raised = await position();
        await putKeyboardAway();
        await atRest(field);
      } else if (platform === 'ios') await keyboard(false, 'the SwiftUI sheet opened');
      else await expect(screen.getByRole('dialog', 'Edit name')).toBeVisible();
      const before = await overlayPosition(field, done);
      await field.tap();
      if (isMobile(platform)) {
        await keyboard(true, 'the field was tapped');
        const tapped = await position();
        if (raised) {
          expect(tapped, 'the sheet opened at the place above the keyboard').toEqual(raised);
          await expectRaisedOverlay(device!, field, done, before);
        }
      } else await expect(field).toBeFocused();
      await field.fill('Seoul');
      await expect(field).toHaveValue('Seoul');
      if (isMobile(platform)) await expectRaisedOverlay(device!, field, done, before);
      await done.tap();
      await expect(done).toBeHidden();
      if (isMobile(platform)) await keyboard(false, 'the sheet closed');
      else await expect(edit).toBeFocused();
      await edit.tap();
      await expect(field).toHaveValue('Seoul', { timeout: 15000 });
      if (platform === 'android') {
        await keyboard(true, 'the sheet opened again: the keyboard is up without a tap');
        await atRest(field);
        await expectRaisedOverlay(device!, field, done, before);
        await putKeyboardAway();
      }
      await expect.poll(() => overlayPosition(field, done), { timeout: 15000 }).toEqual(before);
      if (!isMobile(platform)) await field.press('Escape');
      else if (platform === 'android') await device!.back();
      else await done.tap();
      await expect(done).toBeHidden();
      // Without a soft keyboard to put away, closing the sheet hands focus back to what opened it.
      if (!isMobile(platform)) await expect(edit).toBeFocused();
    },
  );
}
