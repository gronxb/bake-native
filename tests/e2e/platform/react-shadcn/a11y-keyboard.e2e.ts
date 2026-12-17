import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { expectExpanded, expectLiveStatus } from '../../support/a11y.ts';
import { isMobile, isWeb, only } from '../../support/platform.ts';
import { backToIndex, control, openComponent } from '../../support/react-shadcn/gallery.ts';

// examples/react-shadcn: hardware-keyboard and close-request interaction accessibility on real
// Radix/shadcn components (Dialog FocusScope Tab trapping, Tabs & RadioGroup roving arrow-key
// focus, DropdownMenu keyboard navigation & Escape/Back dismissal with aria-expanded).
const HARDWARE_KEYBOARD = only(
  ['web', 'macos', 'windows'],
  'drives Radix modal Tab trapping and roving arrow-key navigation with a hardware keyboard',
);

const CLOSE_REQUEST = only(
  ['android', 'web', 'macos', 'windows'],
  "sends the platform's close request (Escape on hardware keyboard, Back on Android; iOS has neither)",
);

test(
  'shadcn Dialog traps Tab and Shift+Tab focus inside the modal and wraps',
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], ...HARDWARE_KEYBOARD, timeout: 120000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    const edit = screen.getByRole('button', 'Edit summary');
    await edit.tap();

    const dialog = screen.getByRole('dialog', 'Pause weekly summary?');
    await expect(dialog).toBeVisible();
    const close = dialog.getByRole('button').first();
    const cancel = screen.getByRole('button', 'Cancel');
    const pause = screen.getByRole('button', 'Pause summary');

    // Focus enters on the dialog's first control (Close); background trigger is hidden by aria-hidden.
    await expect(close).toBeFocused();
    await expect(edit).toHaveCount(0);

    // Forward Tab cycles Close -> Cancel -> Pause summary -> wraps back to Close.
    await close.press('Tab');
    await expect(cancel).toBeFocused();
    await cancel.press('Tab');
    await expect(pause).toBeFocused();
    await pause.press('Tab');
    await expect(close).toBeFocused();

    // Reverse Shift+Tab wraps backward from Close -> Pause summary -> Cancel -> Close.
    await close.press('Shift+Tab');
    await expect(pause).toBeFocused();
    await pause.press('Shift+Tab');
    await expect(cancel).toBeFocused();
    await cancel.press('Shift+Tab');
    await expect(close).toBeFocused();

    // Escape closes the modal and restores focus to its trigger.
    await close.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(edit).toBeFocused();
  },
);

test(
  'shadcn Tabs and Radio Group move roving focus and selection with arrow keys',
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], ...HARDWARE_KEYBOARD, timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');

    // 1. Radix Tabs: ArrowRight/ArrowLeft rove focus and loop selection.
    await openComponent(screen, platform, 'Tabs');
    const account = screen.getByRole('tab', 'Account');
    const password = screen.getByRole('tab', 'Password');
    await account.tap();
    await expect(account).toBeFocused();
    await expect(account).toBeSelected();

    await account.press('ArrowRight');
    await expect(password).toBeFocused();
    await expect(password).toBeSelected();
    await expect(account).not.toBeSelected();
    await expect(screen.getByText('Change your password here.')).toBeVisible();

    await password.press('ArrowRight');
    await expect(account).toBeFocused();
    await expect(account).toBeSelected();

    await account.press('ArrowLeft');
    await expect(password).toBeFocused();
    await expect(password).toBeSelected();
    await backToIndex(screen, platform);

    // 2. Radix Radio Group: ArrowDown/ArrowUp rove focus and wrap. On native macOS/Windows,
    // packages/react/src/radix/radio-group.js auto-selects on arrow focus synchronously; on web,
    // published @radix-ui/react-radio-group clears isArrowKeyPressedRef on Playwright's instant
    // synthetic keyup before RovingFocus's setTimeout(focus) fires, so web confirms with Space.
    await openComponent(screen, platform, 'Radio Group');
    const defaultRadio = screen.getByRole('radio', 'default');
    const comfortable = screen.getByRole('radio', 'comfortable');
    const compact = screen.getByRole('radio', 'compact');
    await comfortable.tap();
    await expect(comfortable).toBeFocused();
    await expect(comfortable).toBeChecked();

    await comfortable.press('ArrowDown');
    await expect(compact).toBeFocused();
    if (isWeb(platform)) await compact.press('Space');
    await expect(compact).toBeChecked();
    await expect(comfortable).not.toBeChecked();
    await expectLiveStatus(screen, platform, 'Density: compact');

    await compact.press('ArrowDown');
    await expect(defaultRadio).toBeFocused();
    if (isWeb(platform)) await defaultRadio.press('Space');
    await expect(defaultRadio).toBeChecked();
    await expectLiveStatus(screen, platform, 'Density: default');

    await defaultRadio.press('ArrowUp');
    await expect(compact).toBeFocused();
    if (isWeb(platform)) await compact.press('Space');
    await expect(compact).toBeChecked();
    await expectLiveStatus(screen, platform, 'Density: compact');
  },
);

test(
  'shadcn Dropdown Menu navigates items with arrow keys, selects with Enter and restores aria-expanded',
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], ...HARDWARE_KEYBOARD, timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Dropdown Menu');

    const trigger = screen.getByRole('button', 'Open menu');
    await expectExpanded(trigger, platform, false);

    // Keyboard open with Enter expands the modal menu (background trigger is hidden by hideOthers)
    // and moves focus to the first menuitem.
    await trigger.press('Enter');
    const menu = screen.getByRole('menu');
    const profile = screen.getByRole('menuitem', 'Profile ⇧⌘P');
    const billing = screen.getByRole('menuitem', 'Billing ⌘B');
    await expect(menu).toBeVisible();
    await expect(profile).toBeVisible();
    await expect(profile).toBeFocused();

    // ArrowDown moves focus to Billing; ArrowUp returns to Profile; ArrowDown + Enter selects Billing.
    await profile.press('ArrowDown');
    await expect(billing).toBeFocused();
    await billing.press('ArrowUp');
    await expect(profile).toBeFocused();
    await profile.press('ArrowDown');
    await expect(billing).toBeFocused();
    await billing.press('Enter');

    await expect(billing).toBeHidden();
    await expectExpanded(trigger, platform, false);
    await expect(trigger).toBeFocused();
    await expectLiveStatus(screen, platform, 'Last: Billing · Status bar on · bottom');
  },
);

test(
  "the platform's close request dismisses shadcn Dropdown Menu and restores expanded state",
  { tags: [...scenarioTags('react-shadcn'), 'a11y'], ...CLOSE_REQUEST, timeout: 180000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Dropdown Menu');

    const trigger = control(screen, platform, 'button', 'Open menu');
    const profile = control(screen, platform, 'menuitem', 'Profile ⇧⌘P');
    await expectExpanded(trigger, platform, false);
    await trigger.tap();
    await expect(profile).toBeVisible();

    if (isMobile(platform)) await device!.back();
    else await screen.getByRole('menu').press('Escape');

    await expect(profile).toBeHidden();
    await expectExpanded(trigger, platform, false);
    if (!isMobile(platform)) await expect(trigger).toBeFocused();
    await expectLiveStatus(screen, platform, 'Last: none · Status bar on · bottom');
  },
);
