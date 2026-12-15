import { expect, type Role, type Screen } from 'e2e';
import { atRest } from '../at-rest.ts';
import { isWeb } from '../platform.ts';

// examples/react-shadcn, the component gallery: the index lists the components, each entry opens
// that component's page with its demo.

const IOS_BUTTON_ROLES = new Set(['button', 'checkbox', 'switch', 'tab', 'option']);
const ANDROID_BUTTON_ROLES = new Set(['button', 'tab', 'option']);
// AX on macOS has one menu item role, and reads an option as static text (the macOS engine reads no
// AX role as an option); iOS and Android name an option a button.
const NATIVE_ROLES: Partial<Record<Role, Role>> = {
  menuitemcheckbox: 'menuitem',
  menuitemradio: 'menuitem',
  option: 'text' as Role,
};

/**
 * A control by the role its markup gives it. The web and the Windows host report that ARIA role (the
 * DOM, UI Automation). iOS and Android report the trait of the native view that draws it: a button
 * for a tab or an option, and a menu item, with its checked state, for a checkbox or radio menu
 * item. AX on macOS has one menu item role too.
 */
export function control(screen: Screen, platform: string, role: Role, name?: string | RegExp) {
  if (platform === 'web' || platform === 'windows') {
    return name === undefined ? screen.getByRole(role) : screen.getByRole(role, name);
  }
  const buttonRoles = platform === 'ios' ? IOS_BUTTON_ROLES : platform === 'android' ? ANDROID_BUTTON_ROLES : undefined;
  const mapped = buttonRoles?.has(role) ? 'button' : (NATIVE_ROLES[role] ?? role);
  return name === undefined ? screen.getByRole(mapped) : screen.getByRole(mapped, name);
}

/**
 * Opens a component's page from the index. Only the web lists every entry at once: a device and the
 * desktop window show what is on screen, so the index scrolls until the entry is.
 */
export async function openComponent(screen: Screen, platform: string, title: string) {
  const native = !isWeb(platform);
  const entry = native ? screen.getByRole('button', title) : screen.getByRole('list').getByRole('button', title);
  if (native) {
    await screen.scrollUntilVisible(entry, { direction: 'down' });
    // A touch on a list still coasting only stops it, so the page it opens would miss its first press.
    await atRest(entry);
  }
  await entry.tap();
  await expect(screen.getByRole('button', 'Back to components')).toBeVisible();
}

/** Leaves a component's page for the index: the page's back button is gone, and on the web the index heading is back. */
export async function backToIndex(screen: Screen, platform: string) {
  await screen.getByRole('button', 'Back to components').tap();
  await expect(screen.getByRole('button', 'Back to components')).toBeHidden();
  if (isWeb(platform)) await expect(screen.getByRole('heading', { name: 'shadcn/ui', level: 1 })).toBeVisible();
}
