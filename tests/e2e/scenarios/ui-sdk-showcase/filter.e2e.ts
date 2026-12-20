import { cssBox, cssScale } from '../../support/css-box.ts';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { ariaRole, isMobile } from '../../support/platform.ts';

// examples/ui-sdk-showcase (Octane) and examples/react-ui-sdk-showcase, the service filter.

for (const react of [false, true]) {
  const id = react ? 'ui-sdk-showcase-react' : 'ui-sdk-showcase';
  const renderer = react ? 'React' : 'Octane';

  // The first keystroke in the focused field inserts the Clear button beside it, a <button> with
  // element content (an icon and a label).
  // - The keystroke stays typed. On iOS and Android the host's copy of the field's value was the one
  //   from before the keystroke; the sibling made the field narrower, its reconfigure put the older
  //   value back and the first character vanished. In React the handler reads event.currentTarget,
  //   which a native input event once did not have: typing filtered nothing.
  // - The button's icon and label are laid out side by side (the Rust core used to drop the element
  //   children of a <button>), it is a button named by its content, and a tap on it clears the filter.
  test(
    renderer + ' UI SDK filter keeps the first keystroke, filters the services, and Clear restores them',
    { tags: scenarioTags(id), timeout: 120000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const field = screen.getByRole('textbox', 'Filter services');
      await screen.scrollUntilVisible(field, { direction: 'down' });
      const clear = screen.getByRole('button', 'Clear');
      await expect(clear).toBeHidden();
      // One character first: it is the keystroke that inserts the button.
      await field.pressSequentially('c');
      await expect(clear).toBeVisible();
      await expect(field).toHaveValue('c');
      await field.pressSequentially('heckout', { delay: 120 });
      await expect(field).toHaveValue('checkout');
      // Android's keyboard covers the filtered row and takes it out of the accessibility tree.
      if (platform === 'android') await device!.dismissKeyboard();
      // The rows may sit under the keyboard: matched, not necessarily in view.
      await expect(screen.getByRole('button', 'Open checkout-api')).toHaveCount(1);
      await expect(screen.getByRole('button', 'Open media-resizer')).toHaveCount(0);
      const raw = await clear.boundingBox();
      if (!raw) throw new Error('The Clear button needs a box');
      const box = cssBox(raw, await cssScale(platform, device));
      // The icon (12 px) and the label side by side: wider than the label alone, as tall as a line.
      expect(box.width).toBeGreaterThan(40);
      expect(box.height).toBeGreaterThan(12);
      await clear.tap();
      await expect(field).toHaveValue('');
      await expect(clear).toBeHidden();
      await expect(screen.getByRole('button', 'Open media-resizer')).toHaveCount(1);
    },
  );

  // A tap anywhere else takes the focus from the field, as in Chromium (the focus goes to what was
  // tapped when it can take it, else to the body), and a field that loses the focus gives the soft
  // keyboard up. The same when the field goes away (another view tab unmounts it). The core owns the
  // focus; a host only follows it.
  // - a <button> (Clear, beside the field): the focus leaves and the button clears the filter;
  // - plain text ("1 of 6 need attention", under the field): the focus leaves;
  // - another view tab: the field is unmounted.
  // A browser and a desktop window show where the focus is; a phone shows it by its keyboard.
  test(
    renderer + ' UI SDK filter loses the focus to a tap elsewhere and to another view tab',
    { tags: [...scenarioTags(id), 'a11y'], timeout: 180000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const mobile = isMobile(platform);
      const field = screen.getByRole('textbox', 'Filter services');
      await screen.scrollUntilVisible(field, { direction: 'down' });
      const keyboard = (up: boolean, after: string) =>
        expect
          .poll(() => device!.isKeyboardShown(), {
            timeout: 15000,
            message: `${after}: soft keyboard ${up ? 'up' : 'down'}`,
          })
          .toBe(up);
      const focusFilter = async () => {
        if (mobile) {
          // Clear shrinks the list and the scroll offset clamps: the field may be above the viewport.
          await screen.scrollUntilVisible(field, { direction: 'up' });
          // A slow drag (no fling) brings the field below the toolbar and above where the keyboard
          // comes up, so the tap lands on it.
          const box = await atRest(field);
          const dy = Math.max(-300, Math.min(300, 250 - box.y));
          if (Math.abs(dy) > 40) {
            await screen.swipe({ from: { x: '50%', y: 400 }, to: { x: '50%', y: 400 + dy }, duration: 900 });
            await atRest(field);
          }
        }
        await field.tap();
        if (mobile) await keyboard(true, 'the field tapped');
        else await expect(field).toBeFocused();
      };

      await focusFilter();
      await field.pressSequentially('c');
      const clear = screen.getByRole('button', 'Clear');
      await expect(clear).toBeVisible();
      await clear.tap();
      if (mobile) {
        await keyboard(false, 'a <button> tapped');
        await screen.scrollUntilVisible(field, { direction: 'up' });
      } else await expect(field).not.toBeFocused();
      await expect(field).toHaveValue('');

      await focusFilter();
      await screen.getByText('1 of 6 need attention').tap();
      if (mobile) await keyboard(false, 'plain text tapped');
      else await expect(field).not.toBeFocused();

      await focusFilter();
      const tab = (name: string) => screen.getByRole(ariaRole(platform, 'tab', 'button'), name);
      await tab('Deploys').tap();
      await expect(field).toHaveCount(0);
      if (mobile) {
        await keyboard(false, 'the field unmounted by another tab');
        // The other panel's height moves the page; find the tabs again.
        await screen.scrollUntilVisible(tab('Services'), { direction: 'up' });
      }
      await tab('Services').tap();
      await expect(field).toHaveCount(1);
    },
  );
}
