import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { systemDialogs } from '../../support/native-dialogs/dialogs.ts';

// The example's sheet has `preventDismiss` while its name differs from the one it opened with. The user's own ways
// out have to leave the sheet and its text alone: a pull on iOS, Back on Android, Escape elsewhere, and a press
// outside on all but iOS.
for (const id of ['universal-ui', 'universal-ui-react'] as const) {
  test(
    `${id}: a BottomSheet with unsaved text stays open until the app closes it`,
    { tags: [...scenarioTags(id), 'input'], timeout: 180000 },
    async ({ app, browser, device, platform, screen }: Fixtures) => {
      const dialogs = await systemDialogs({ browser, device, platform, screen });
      await openScenario({ app, device, platform }, id);
      const edit = screen.getByRole('button', 'Edit name');
      const field = screen.getByRole('textbox', 'Display name');
      const done = screen.getByRole('button', 'Done');

      // Only Android can put the keyboard away. On iOS the sheet's buttons stand above it.
      const keyboardAway = async () => {
        if (platform === 'android' && (await device!.isKeyboardShown())) await device!.dismissKeyboard();
      };
      const pressOutside = async () => {
        const box = await atRest(field);
        await screen.tapAt({ x: box.x + 20, y: box.y / 2 });
      };
      // The way of the system: a pull on iOS, Back on Android, Escape elsewhere.
      const systemWay = async () => {
        if (platform === 'ios') {
          // From just above the field, still in the sheet, to just above the screen's lower edge.
          const box = await atRest(field);
          const from = { x: box.x + box.width / 2, y: box.y - 8 };
          const to = { ...from, y: (await device!.viewport()).height - 20 };
          expect(from.y, 'the pull starts on the screen').toBeGreaterThan(0);
          expect(to.y - from.y, 'the pull has room below the field').toBeGreaterThan(100);
          await screen.swipe({ from, to, duration: 300 });
        } else if (platform === 'android') {
          // The first Back would only close the keyboard.
          await keyboardAway();
          await device!.back();
        } else await field.press('Escape');
      };
      const open = async (name: string) => {
        await edit.tap();
        await expect(field).toHaveValue(name, { timeout: 15000 });
      };

      // Control: each way closes a sheet without a change.
      await open('Ada');
      // The sheet's text lies above the field, so a pull that starts above the field starts in the sheet. iOS also
      // gives the field this text, as its name: if the first match were the field, the check would fail.
      const top = (await atRest(field)).y;
      const title = await atRest(screen.getByText('Display name', { exact: true }).first());
      expect(title.y + title.height, 'the title ends above the field').toBeLessThanOrEqual(top);
      await systemWay();
      await expect(done, 'the way of the system closes a free sheet').toBeHidden();
      if (platform !== 'ios') {
        await open('Ada');
        await pressOutside();
        await expect(done, 'a press outside closes a free sheet').toBeHidden();
      }

      await open('Ada');
      await field.fill('Seoul');
      await expect(field).toHaveValue('Seoul');
      await systemWay();
      await atRest(field);
      await expect(field, 'the way of the system leaves the text alone').toHaveValue('Seoul');
      if (platform !== 'ios') {
        await pressOutside();
        await atRest(field);
        await expect(field, 'a press outside leaves the text alone').toHaveValue('Seoul');
      }

      // The app's own Close asks first. The question has to open above the sheet.
      const close = async (press: 'ok' | 'cancel') => {
        await keyboardAway();
        const button = screen.getByRole('button', 'Close');
        await atRest(button);
        await dialogs.answer(() => button.tap(), { kind: 'confirm', message: 'Discard your changes?', press });
      };
      await close('cancel');
      await expect(field, 'Cancel keeps the text').toHaveValue('Seoul');
      await close('ok');
      await expect(done, 'OK closes the held sheet').toBeHidden();

      await open('Ada');
      await field.fill('Seoul');
      await expect(field).toHaveValue('Seoul');
      await keyboardAway();
      await atRest(done);
      await done.tap();
      await expect(done, 'the app closes the held sheet').toBeHidden();

      // The app kept the name, and the sheet is free again when nothing is unsaved.
      await open('Seoul');
      await systemWay();
      await expect(done).toBeHidden();
    },
  );
}
