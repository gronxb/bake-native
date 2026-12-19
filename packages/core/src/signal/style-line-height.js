// Pure CSS Inline Layout 3 `line-height` parser/encoder for BakeNative Signal Engine.
//
// Distinguishes CSS unitless multipliers (`lineHeight: 1.5`, `'1.5'`, `0`) from explicit
// lengths (`'24px'`, `'1.5em'`, `'1.5rem'`, `'150%'`, `'2vw'`, `'2vh'`) and `'normal'`:
// - unitless `<number [0,∞]>` -> `unitFr` (multiplies computed `font-size` and inherits as factor)
// - `'normal'`                -> `unitAuto` (resets to font normal metrics and inherits as normal)
// - `<length-percentage [0,∞]>` -> matching length/percent unit (computed to px, inherits as px)
// - negative, non-finite, CSS functions (`var()`, `calc()`), or `!important` -> `null`

const STRICT_CSS_NUM_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;

function parseNonNegNumber(raw) {
  if (!STRICT_CSS_NUM_RE.test(raw)) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n === 0 ? 0 : n;
}

/**
 * Encode an inline CSS `lineHeight` value into `{ value, unit }`, or `null` if invalid or
 * handled by `bake-css` (e.g. `var(...)`, `calc(...)`, `!important`).
 */
export function encodeLineHeightEntry(val, units) {
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val < 0) return null;
    return { value: val === 0 ? 0 : val, unit: units.unitFr };
  }
  if (typeof val !== 'string') return null;
  const s = val.trim().toLowerCase();
  if (!s || s.includes('(') || s.includes('!')) return null;
  if (s === 'normal') return { value: 0, unit: units.unitAuto };

  if (s.endsWith('%')) {
    const n = parseNonNegNumber(s.slice(0, -1));
    return n !== null ? { value: n, unit: units.unitPercent } : null;
  }
  if (s.endsWith('px')) {
    const n = parseNonNegNumber(s.slice(0, -2));
    return n !== null ? { value: n, unit: units.unitPoint } : null;
  }
  if (s.endsWith('rem')) {
    const n = parseNonNegNumber(s.slice(0, -3));
    return n !== null ? { value: n, unit: units.unitRem } : null;
  }
  if (s.endsWith('em')) {
    const n = parseNonNegNumber(s.slice(0, -2));
    return n !== null ? { value: n, unit: units.unitEm } : null;
  }
  if (s.endsWith('dvw') || s.endsWith('svw') || s.endsWith('lvw')) {
    const n = parseNonNegNumber(s.slice(0, -3));
    return n !== null ? { value: n, unit: units.unitVw } : null;
  }
  if (s.endsWith('dvh') || s.endsWith('svh') || s.endsWith('lvh')) {
    const n = parseNonNegNumber(s.slice(0, -3));
    return n !== null ? { value: n, unit: units.unitVh } : null;
  }
  if (s.endsWith('vw')) {
    const n = parseNonNegNumber(s.slice(0, -2));
    return n !== null ? { value: n, unit: units.unitVw } : null;
  }
  if (s.endsWith('vh')) {
    const n = parseNonNegNumber(s.slice(0, -2));
    return n !== null ? { value: n, unit: units.unitVh } : null;
  }

  const n = parseNonNegNumber(s);
  return n !== null ? { value: n, unit: units.unitFr } : null;
}
