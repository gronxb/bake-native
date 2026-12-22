/** Display values that do not trigger HTML `<button>` block-axis centering on web. */
export const PRESSABLE_ALLOWED_DISPLAYS = Object.freeze(
  new Set(['flex', 'inline-flex', 'grid', 'inline-grid', 'none', 'contents']),
);

/**
 * Returns an actionable warning when `<Pressable>` uses a display value that HTML `<button>`
 * vertically centers on web (`block`, `inline-block`, `flow-root`, etc.).
 * @param {unknown} display
 * @returns {string | undefined}
 */
export function pressableDisplayWarning(display) {
  if (typeof display !== 'string') return undefined;
  const value = display.trim().toLowerCase();
  if (!value || PRESSABLE_ALLOWED_DISPLAYS.has(value)) return undefined;
  return (
    `<Pressable> uses display: "${value}", which HTML <button> vertically centers on web. ` +
    'Use display: flex (or inline-flex) with explicit alignItems and justifyContent for label alignment.'
  );
}

const warnedWebPressableClasses = new Set();

export function resetPressableDisplayWarningsForTests() {
  warnedWebPressableClasses.clear();
}

/**
 * Dev-only web check for a mounted `<Pressable>` element. Reads `getComputedStyle(el).display`
 * once and warns once per normalized class key when a non-flex/non-grid display is active.
 * @param {any} el
 * @param {unknown} classKey
 * @param {{ getComputedStyle?: (el: any) => { display?: string } | null | undefined; warn?: (message: string) => void; warned?: Set<string> }} [options]
 * @returns {string | undefined}
 */
export function checkWebPressableDisplay(el, classKey, options = {}) {
  if (!el) return undefined;
  const warned = options.warned ?? warnedWebPressableClasses;
  const key = typeof classKey === 'string' ? classKey.trim().replace(/\s+/g, ' ') : '';
  if (key && warned.has(key)) return undefined;
  const win = el.ownerDocument?.defaultView ?? (typeof globalThis.getComputedStyle === 'function' ? globalThis : null);
  const readStyle = options.getComputedStyle ?? win?.getComputedStyle;
  if (typeof readStyle !== 'function') return undefined;
  const style = options.getComputedStyle ? readStyle(el) : readStyle.call(win, el);
  const display = style?.display;
  const base = pressableDisplayWarning(display);
  if (!base) return undefined;
  const dedupeKey = key || '\0' + String(display).trim().toLowerCase();
  if (warned.has(dedupeKey)) return undefined;
  warned.add(dedupeKey);
  const message = key ? `${base} (class: "${key}")` : base;
  const warn = options.warn ?? console.warn;
  warn(message);
  return message;
}
