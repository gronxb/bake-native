import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile, option, tapsAtPoint } from '../../support/platform.ts';

// tests/controls: a Universal UI Picker with no Host around it. Its field is drawn with CSS and a
// transparent <select> over it opens the platform's menu: a pull-down of buttons on iOS, a
// drop-down list on Android, the browser's and the desktop host's own select elsewhere. The
// picked item reaches onValueChange, and a disabled Picker takes no press.

test(
  'a Universal UI Picker outside Host opens the platform menu, commits a selection and takes no press when disabled',
  { tags: scenarioTags('native-controls') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'native-controls');
    // iOS reads the select as the button that pulls its menu down; elsewhere it is a combobox.
    const picker = screen.getByRole(platform === 'ios' ? 'button' : 'combobox', 'Color theme');
    await expect(screen.getByText('Theme setting: system')).toBeVisible();
    await expect(picker).toBeEnabled();

    // A finger opens the menu and taps the item. A pointer has no stable way into the browser's or
    // the desktop host's own menu, so there the option is picked on the control itself.
    const item = (label: string) =>
      platform === 'ios'
        ? screen.getByRole('button', label, { exact: true })
        : screen.getByText(label, { exact: true });
    if (isMobile(platform)) {
      await expect(item('Dark mode')).toHaveCount(0);
      await picker.tap();
      await expect(item('Dark mode')).toBeVisible();
      await item('Dark mode').tap();
    } else await picker.selectOption(option(platform, 'Dark mode', 'dark'));
    await expect(screen.getByText('Theme setting: dark')).toBeVisible();

    await screen.getByRole('button', 'Disable theme picker').tap();
    await expect(picker).toBeDisabled();
    if (tapsAtPoint(platform)) {
      const { x, y, width, height } = await picker.boundingBox();
      await screen.tapAt({ x: x + width / 2, y: y + height / 2 });
    } else {
      // Accessibility reports the control disabled, and the press it would make is refused.
      const refused = await picker.tap({ timeout: 5000 }).then(
        () => '',
        (error: Error) => error.message,
      );
      expect(refused, 'the press on the disabled Picker is refused').toContain('disabled');
    }
    if (isMobile(platform)) await expect(item('System')).toHaveCount(0);
    await expect(screen.getByText('Theme setting: dark'), 'the disabled Picker keeps its value').toBeVisible();
    await expect(screen.getByRole('button', 'Enable theme picker')).toBeVisible();
  },
);
