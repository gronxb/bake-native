import { expect, type Locator, type Screen } from 'e2e';
import { ariaRole, isMobile } from './platform.ts';

/** A tab control across all five targets (`tab` on web/desktop, `button` on iOS/Android). */
export function tabControl(screen: Screen, platform: string, name: string): Locator {
  return screen.getByRole(ariaRole(platform, 'tab', 'button'), name);
}

/** A switch control across all five targets (`button` on iOS, `switch` elsewhere). */
export function switchControl(screen: Screen, platform: string, name: string): Locator {
  return screen.getByRole(platform === 'ios' ? 'button' : 'switch', name);
}

/**
 * Asserts the accessible expanded/collapsed state of a disclosure or menu trigger where the target
 * engine exposes it (`toBeExpanded` on web/macOS/Windows, `accessibilityValue` on iOS).
 * Android's `BakeViewHost` writes `AccessibilityNodeInfo.stateDescription = "expanded"|"collapsed"`
 * on API >= 30, but upstream `agent-device` / `@e2e-dev/mobile` does not project Android's
 * `stateDescription` string into `states.expanded` or `value` yet; callers always pair this with
 * checking the controlled panel/menu visibility across all five targets.
 */
export async function expectExpanded(locator: Locator, platform: string, expanded: boolean) {
  if (platform === 'ios') {
    await expect(locator).toHaveValue(expanded ? 'expanded' : 'collapsed');
    return;
  }
  if (platform === 'android') return;
  if (expanded) await expect(locator).toBeExpanded();
  else await expect(locator).not.toBeExpanded();
}

/**
 * Asserts the accessible checked state of a `role="switch"` control across all five targets.
 * UIKit exposes a switch as a `.button` whose value is `"1"` / `"0"`; the other four targets
 * report a checkable `switch`.
 */
export async function expectSwitchChecked(locator: Locator, platform: string, checked: boolean) {
  if (platform === 'ios') {
    await expect(locator).toHaveValue(checked ? '1' : '0');
    return;
  }
  if (checked) await expect(locator).toBeChecked();
  else await expect(locator).not.toBeChecked();
}

/**
 * Asserts the text announced in a polite `role="status"` live region. Web and desktop expose the
 * `status` role directly; mobile exposes its visible text node.
 */
export async function expectLiveStatus(screen: Screen, platform: string, text: string) {
  if (isMobile(platform)) {
    await expect(screen.getByText(text, { exact: true })).toBeVisible();
  } else {
    await expect(screen.getByRole('status')).toHaveText(text);
  }
}
