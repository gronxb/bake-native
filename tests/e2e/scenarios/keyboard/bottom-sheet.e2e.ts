import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { expectRaisedOverlay, overlayPosition } from '../../support/keyboard/overlay.ts';
import { isMobile, isWeb } from '../../support/platform.ts';

for (const id of ['universal-ui', 'universal-ui-react'] as const) {
  test(
    `${id}: BottomSheet lifts the name field and Done above the keyboard and restores on reopen`,
    { tags: [...scenarioTags(id), 'input', 'a11y'], timeout: 180000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const edit = screen.getByRole('button', 'Edit name');
      const field = screen.getByRole('textbox', 'Display name');
      const done = screen.getByRole('button', 'Done');
      await edit.tap();
      await expect(field).toHaveValue('Ada', { timeout: 15000 });
      if (isMobile(platform)) await expect.poll(() => device!.isKeyboardShown(), { timeout: 15000 }).toBe(false);
      else await expect(screen.getByRole('dialog', 'Edit name')).toBeVisible();
      const before = await overlayPosition(field, done);
      await field.tap();
      if (isMobile(platform)) {
        await expect.poll(() => device!.isKeyboardShown(), { timeout: 15000 }).toBe(true);
        // The sheet rides up with the keyboard; type once it has stopped, so the field is not moving.
        await atRest(field);
      } else await expect(field).toBeFocused();
      await field.fill('Seoul');
      await expect(field).toHaveValue('Seoul');
      if (isMobile(platform)) await expectRaisedOverlay(device!, field, done, before);
      await done.tap();
      await expect(done).toBeHidden();
      if (isMobile(platform)) await expect.poll(() => device!.isKeyboardShown(), { timeout: 15000 }).toBe(false);
      else await expect(edit).toBeFocused();
      await edit.tap();
      await expect(field).toHaveValue('Seoul', { timeout: 15000 });
      await expect.poll(() => overlayPosition(field, done), { timeout: 15000 }).toEqual(before);
      if (isWeb(platform)) await field.press('Escape');
      else if (platform === 'android') await device!.back();
      else await done.tap();
      await expect(done).toBeHidden();
      // Without a soft keyboard to put away, closing the sheet hands focus back to what opened it.
      if (!isMobile(platform)) await expect(edit).toBeFocused();
    },
  );
}
