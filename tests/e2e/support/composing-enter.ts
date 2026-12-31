import type { Fixtures } from '../scenarios.ts';

/**
 * The keydown of the Enter that ends a word of an input method (Korean, Japanese), as a browser
 * reports it to the page: keyCode 229, with `isComposing` in Chromium and without it in Safari.
 */
export const COMPOSING_ENTERS = [
  { browser: 'Chromium', isComposing: true },
  { browser: 'Safari', isComposing: false },
] as const;

/** Sends that keydown to the focused field. The runner's keyboard cannot compose. */
export async function pressComposingEnter(browser: NonNullable<Fixtures['browser']>, isComposing: boolean) {
  const tag = await browser.evaluate((composing: boolean) => {
    const field = document.activeElement!;
    field.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 229,
        isComposing: composing,
        bubbles: true,
        cancelable: true,
      }),
    );
    return field.tagName;
  }, isComposing);
  if (tag !== 'INPUT' && tag !== 'TEXTAREA') throw new Error(`Expected the focus in a text field, not in ${tag}`);
}
