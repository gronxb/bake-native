/**
 * The tag this screen renders in, from the app's `locales` in `bake.config.ts`. On the web a
 * saved app choice comes first, then the user's preferred languages, then the first declared
 * locale. On iOS, Android, macOS and Windows it is always the first declared locale, the one the
 * first screen is baked in. The tag stays fixed for the life of the screen. Use it to initialize
 * a translation table synchronously.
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
 * device again. On the web it is saved in localStorage and resolved before the browser's languages
 * from the next page load on; the screens of this load keep their locale. The iOS, Android, macOS
 * and Windows hosts save nothing yet: there `locale()` stays the first configured tag. Throws a
 * RangeError for a tag outside the app's locales.
 */
export function setLocale(tag: string | null): void;

/** {@link resolveLocale} with the app's saved choice ('' none) first. */
export function resolveWithSaved(
  saved: string,
  preferred: readonly string[],
  supported: readonly string[],
): string | null;
