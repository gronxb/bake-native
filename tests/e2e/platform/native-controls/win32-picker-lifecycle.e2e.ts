import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// Windows GPUI native Win32 TrackPopupMenuEx lifecycle checks for <Picker>:
// 1. Timers, requestAnimationFrame, and a CSS @keyframes animation advance while the menu stays open.
// 2. Options mutating (prepending an item at index 0) while open still commits the snapshot item
//    picked by the user ("Dark mode" -> "dark"), never the newly shifted item at that index.
// 3. Unmounting the Picker while open dismisses the popup menu immediately without changing value
//    and keeps focus sane.
// 4. Closing the window while the popup menu is open exits cleanly with zero crash or UAF.

const tags = [...scenarioTags('native-controls'), 'a11y'];
const windowsOnly = only(
  ['windows'],
  'exercises native Win32 TrackPopupMenuEx modal menu lifecycle while open on Windows GPUI',
);

function parseActivity(text: string): { t: number; r: number; a: number } {
  const m = /t=(\d+)\s+r=(\d+)\s+a=(\d+)/.exec(text);
  if (!m) throw new Error(`unexpected activity text: ${JSON.stringify(text)}`);
  return { t: Number(m[1]), r: Number(m[2]), a: Number(m[3]) };
}

test(
  'Win32 Picker menu keeps timers, rAF and CSS animations advancing, honors snapshot options on mutation, dismisses on unmount, and closes cleanly',
  { tags, ...windowsOnly },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'native-controls');
    const picker = screen.getByRole('combobox', 'Color theme');
    await expect(picker).toBeVisible();
    await expect(screen.getByText('Theme setting: system')).toBeVisible();

    // 1. Timers, requestAnimationFrame, and CSS @keyframes animation advance while menu stays open.
    await screen.getByRole('button', 'Arm menu timers').tap();
    const box = await picker.boundingBox();
    await screen.tapAt({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await expect(picker, 'clicking Picker opens the native Win32 popup menu').toBeExpanded();

    const activityNode = screen.getByTestId('menu-activity');
    const before = parseActivity((await activityNode.textContent()) ?? '');
    // Poll while the menu remains open until timers, rAFs, AND the CSS animation all advance.
    await expect
      .poll(
        async () => {
          const cur = parseActivity((await activityNode.textContent()) ?? '');
          return cur.t > before.t + 3 && cur.r > before.r + 5 && cur.a === 1;
        },
        { timeout: 3000, message: 'timers, rAF, and CSS animation advance while Win32 menu is open' },
      )
      .toBe(true);
    await expect(picker, 'popup menu is still open after timers, rAF, and CSS animation advanced').toBeExpanded();
    await picker.press('Escape');
    await expect(picker).not.toBeExpanded();

    // 2. Prepending an option at index 0 while menu is open still commits snapshot "Dark mode".
    await screen.getByRole('button', 'Arm prepend option').tap();
    await screen.tapAt({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await expect(picker).toBeExpanded();
    await expect(screen.getByText('Prepended: yes')).toBeVisible();
    await expect(picker, 'popup menu stays open while options mutate').toBeExpanded();
    // Choose the 2nd item in the open-time snapshot ("Dark mode"); live index 1 is now "System".
    await picker.press('ArrowDown');
    await picker.press('ArrowDown');
    await picker.press('Enter');
    await expect(picker).not.toBeExpanded();
    await expect(screen.getByText('Theme setting: dark')).toBeVisible();

    // 3. Unmounting the Picker while its menu is open dismisses the menu cleanly and keeps focus sane.
    await screen.getByRole('button', 'Arm unmount picker').tap();
    await screen.tapAt({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await expect(picker).toBeExpanded();
    await expect(picker, 'unmounted picker disappears while menu is open').toHaveCount(0);
    await expect(
      screen.getByText('Theme setting: dark'),
      'unmounting open picker applies no value change',
    ).toBeVisible();
    // Window still responds cleanly to input with sane focus after EndMenu() dismissal.
    const countBtn = screen.getByRole('button', 'Clicked 0');
    await countBtn.tap();
    await expect(screen.getByRole('button', 'Clicked 1')).toBeVisible();

    // 4. Closing the window while the popup menu is open exits cleanly with zero crash / UAF.
    //    Re-opening the scenario stops the live GPUI host window while TrackPopupMenuEx is open
    //    and verifies a clean exit and healthy relaunch.
    await openScenario({ app, device, platform }, 'native-controls');
    const picker2 = screen.getByRole('combobox', 'Color theme');
    const box2 = await picker2.boundingBox();
    await screen.tapAt({ x: box2.x + box2.width / 2, y: box2.y + box2.height / 2 });
    await expect(picker2).toBeExpanded();
    await openScenario({ app, device, platform }, 'native-controls');
    await expect(screen.getByRole('combobox', 'Color theme')).toBeVisible();
    await expect(screen.getByText('Theme setting: system')).toBeVisible();
  },
);
