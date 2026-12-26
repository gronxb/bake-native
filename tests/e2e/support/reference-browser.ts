// The Chromium that a native screen is compared with. `hover`, `pointer`, `any-hover` and `any-pointer` have to say what
// the device says. Playwright starts a headless Chromium with a mouse on every machine, also beside a phone.
import { chromium, type Browser, type LaunchOptions } from 'playwright';

export type ReferencePointer = 'finger' | 'mouse';

/**
 * Blink's own numbers (`ui/base/pointer/pointer_device.h`): 1 none; for hover 2 yes; for a pointer 2 coarse, 4 fine. No
 * API of Playwright changes them: it passes the ones of a mouse in this same flag, and the last flag counts as a whole.
 * What is missing in it comes from the machine. Measured with Playwright 1.65.1 and Chromium 159.0.8154.6: MEASURE THEM
 * AGAIN when Playwright brings another version. A setting that Blink does not know, or a number that means something
 * else, is told by no error, so `launchReference` asks the page.
 */
const BLINK_SETTINGS: Record<ReferencePointer, string> = {
  finger: 'primaryHoverType=1,availableHoverTypes=1,primaryPointerType=2,availablePointerTypes=2',
  mouse: 'primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
};

const QUERIES: Record<ReferencePointer, readonly string[]> = {
  finger: ['(hover: none)', '(any-hover: none)', '(pointer: coarse)', '(any-pointer: coarse)'],
  mouse: ['(hover: hover)', '(any-hover: hover)', '(pointer: fine)', '(any-pointer: fine)'],
};

/** What a device of `platform` is used with. */
export const pointerOf = (platform: string | undefined): ReferencePointer =>
  platform === 'ios' || platform === 'android' ? 'finger' : 'mouse';

/** Chromium with the pointer of the target platform. Throws when the page does not see it. `settings`: only for tests. */
export async function launchReference(
  options: LaunchOptions,
  pointer: ReferencePointer,
  settings = BLINK_SETTINGS[pointer],
): Promise<Browser> {
  const browser = await chromium.launch({
    ...options,
    args: [...(options.args ?? []), `--blink-settings=${settings}`],
  });
  try {
    const page = await browser.newPage();
    const wrong = await page.evaluate(
      (queries) => queries.filter((query) => !matchMedia(query).matches),
      QUERIES[pointer] as string[],
    );
    await page.close();
    if (wrong.length)
      throw new Error(
        `Chromium ${browser.version()} does not say ${wrong.join(', ')} for a ${pointer}: measure BLINK_SETTINGS again`,
      );
    return browser;
  } catch (error) {
    await browser.close();
    throw error;
  }
}
