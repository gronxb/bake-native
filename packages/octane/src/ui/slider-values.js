// The values a slider from `min` to `max` in `step`s can take, and where a key moves it.
// Functions only (no Octane): the CSS slider in slider-css.tsrx uses them and Node tests call them.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** `value` on the nearest `step` from `min`, inside [min, max]. Any value in the range without a step. */
export function snap(value, min, max, step) {
  const v = clamp(value, min, max);
  if (!(step > 0)) return v;
  return clamp(Number((min + Math.round((v - min) / step) * step).toFixed(10)), min, max);
}

/**
 * Where `key` moves a slider at `value`, as a browser's range input: an arrow by one `step` (a
 * hundredth of the range without one), PageUp and PageDown by a tenth of the range (one step when
 * that is more), Home and End to the ends. undefined for a key that moves no slider.
 */
export function sliderKeyValue(key, value, min, max, step) {
  if (key === 'Home') return min;
  if (key === 'End') return max;
  const small = step > 0 ? step : (max - min) / 100;
  const big = Math.max((max - min) / 10, small);
  const by =
    key === 'ArrowRight' || key === 'ArrowUp'
      ? small
      : key === 'ArrowLeft' || key === 'ArrowDown'
        ? -small
        : key === 'PageUp'
          ? big
          : key === 'PageDown'
            ? -big
            : undefined;
  if (by === undefined) return undefined;
  return snap(Number((value + by).toFixed(10)), min, max, step);
}

/** The value of an ARIA attribute that is true or false: `false` is written out, no value is no attribute. */
export const ariaBoolean = (value) => (value == null ? undefined : String(value));
