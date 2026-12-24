import { expect, type Locator } from 'e2e';
import type { Fixtures } from '../scenarios.ts';

type Keyboards = Pick<Fixtures, 'browser' | 'desktop' | 'device'>;

/**
 * Types `text` where the caret of `field` is. The field must have the focus already: without it, or with the
 * focus in another field, this fails. Nothing here focuses.
 *
 * Use it instead of `pressSequentially` when the place of the caret matters. On a phone `pressSequentially` first
 * taps the middle of the field, which moves the caret, and on iOS it refuses that tap once a text area has
 * scrolled: it takes UIKit's own text container, a view inside the text view, for something that covers it.
 */
export async function typeFocused(field: Locator, text: string, keyboards: Keyboards) {
  await expect(field, `the field has the focus before "${text}" is typed`).toBeFocused();
  await typeAtFocus(text, keyboards);
}

/** Sends `text` to whatever has the focus, through the one keyboard that the target has. */
export async function typeAtFocus(text: string, { browser, desktop, device }: Keyboards) {
  if (browser) await browser.keyboard.type(text);
  else if (desktop) await desktop.keyboard.type(text);
  else if (device) await device.unstable_raw.client.interactions.type({ text });
  else throw new Error(`no keyboard to type "${text}" with: the target gave no browser, desktop or device`);
}
