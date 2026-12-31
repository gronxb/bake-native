/**
 * The tag this screen renders in, from the app's `locales` in `bake.config.ts`. On iOS, Android,
 * macOS and Windows a language the embedding app gives comes first. Then, on every target: the saved
 * app choice, the user's preferred languages, the first declared locale. The tag stays fixed for the
 * life of the screen. Use it to initialize a translation table synchronously.
 */
export function locale(): string;

/** The document's writing direction, `'rtl'` or `'ltr'`. It defaults to the direction of {@link locale}. */
export function dir(): 'ltr' | 'rtl';

/** The tag of `supported` a user with `preferred` languages (most preferred first) sees. */
export function resolveLocale(preferred: readonly string[], supported: readonly string[]): string | null;

/** Whether a BCP 47 tag is written right to left. */
export function isRtl(tag: string): boolean;

/**
 * The app's own language choice: one of its `locales` (bake.config.ts), or `null` / `''` to follow the
 * device again. It is saved, and resolved before the user's languages from the next launch or page
 * load on; the open screens keep their locale. Where an embedding app gives the language, nothing is
 * saved and a warning names the host's property. Throws a RangeError for a tag outside the app's
 * locales.
 */
export function setLocale(tag: string | null): void;

/** {@link resolveLocale} with the app's saved choice ('' none) first. */
export function resolveWithSaved(
  saved: string,
  preferred: readonly string[],
  supported: readonly string[],
): string | null;
