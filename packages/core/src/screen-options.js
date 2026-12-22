// The options `route(...)`, `group(...)`, `registerScreen(...)` and bake.config.ts `screens` share.

/** @param {unknown} value @param {string} label names the call and the option in the error */
export function booleanOption(value, label) {
  if (typeof value !== 'boolean') throw new TypeError(`${label} must be a boolean`);
  return value;
}

/**
 * `firstScreen: 'empty'`: this screen shows nothing until the app runs, on purpose. The build then
 * accepts its empty first screen instead of reporting it (first-screen-empty).
 * @param {unknown} value @param {string} label names the call in the error
 * @returns {'empty' | undefined}
 */
export function firstScreenOption(value, label) {
  if (value === undefined || value === 'empty') return value;
  throw new TypeError(`${label}: firstScreen must be 'empty' or left out, not ${JSON.stringify(value)}`);
}
