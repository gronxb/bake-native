// Pure CSS Logical Properties classification, family-conflict bitmasks, and CSS declaration
// serialization shared by `extra-css.js` and `style-keys.js`.
//
// Keeps 100% parity with the logical properties and shorthands supported by `bake-css`
// (`native/rust/crates/bake-css/src/properties/prop.rs` and `shorthands.rs`), ensuring inline
// logical properties flow through `bake-css` (respecting computed `direction: ltr | rtl`) while
// preserving exact JS key declaration order against any physical/shorthand siblings in the same
// property family.

export const FAMILY_PADDING = 1 << 0;
export const FAMILY_MARGIN = 1 << 1;
export const FAMILY_INSET = 1 << 2;
export const FAMILY_SIZE = 1 << 3;
export const FAMILY_BORDER = 1 << 4;
export const FAMILY_BORDER_RADIUS = 1 << 5;
export const FAMILY_SCROLL_MARGIN = 1 << 6;
export const FAMILY_SCROLL_PADDING = 1 << 7;
export const FAMILY_INLINE_LOGICAL = 1 << 8;

const LOGICAL_PROP_MASK = Object.assign(Object.create(null), {
  // Padding logical shorthands & longhands
  paddingInline: FAMILY_PADDING | FAMILY_INLINE_LOGICAL,
  paddingInlineStart: FAMILY_PADDING | FAMILY_INLINE_LOGICAL,
  paddingInlineEnd: FAMILY_PADDING | FAMILY_INLINE_LOGICAL,
  paddingBlock: FAMILY_PADDING,
  paddingBlockStart: FAMILY_PADDING,
  paddingBlockEnd: FAMILY_PADDING,
  WebkitPaddingStart: FAMILY_PADDING | FAMILY_INLINE_LOGICAL,
  webkitPaddingStart: FAMILY_PADDING | FAMILY_INLINE_LOGICAL,
  WebkitPaddingEnd: FAMILY_PADDING | FAMILY_INLINE_LOGICAL,
  webkitPaddingEnd: FAMILY_PADDING | FAMILY_INLINE_LOGICAL,

  // Margin logical shorthands & longhands
  marginInline: FAMILY_MARGIN | FAMILY_INLINE_LOGICAL,
  marginInlineStart: FAMILY_MARGIN | FAMILY_INLINE_LOGICAL,
  marginInlineEnd: FAMILY_MARGIN | FAMILY_INLINE_LOGICAL,
  marginBlock: FAMILY_MARGIN,
  marginBlockStart: FAMILY_MARGIN,
  marginBlockEnd: FAMILY_MARGIN,
  WebkitMarginStart: FAMILY_MARGIN | FAMILY_INLINE_LOGICAL,
  webkitMarginStart: FAMILY_MARGIN | FAMILY_INLINE_LOGICAL,
  WebkitMarginEnd: FAMILY_MARGIN | FAMILY_INLINE_LOGICAL,
  webkitMarginEnd: FAMILY_MARGIN | FAMILY_INLINE_LOGICAL,
  WebkitMarginBefore: FAMILY_MARGIN,
  webkitMarginBefore: FAMILY_MARGIN,
  WebkitMarginAfter: FAMILY_MARGIN,
  webkitMarginAfter: FAMILY_MARGIN,

  // Inset logical shorthands & longhands
  insetInline: FAMILY_INSET | FAMILY_INLINE_LOGICAL,
  insetInlineStart: FAMILY_INSET | FAMILY_INLINE_LOGICAL,
  insetInlineEnd: FAMILY_INSET | FAMILY_INLINE_LOGICAL,
  insetBlock: FAMILY_INSET,
  insetBlockStart: FAMILY_INSET,
  insetBlockEnd: FAMILY_INSET,

  // Sizing logical longhands
  inlineSize: FAMILY_SIZE,
  blockSize: FAMILY_SIZE,
  minInlineSize: FAMILY_SIZE,
  maxInlineSize: FAMILY_SIZE,
  minBlockSize: FAMILY_SIZE,
  maxBlockSize: FAMILY_SIZE,

  // Border logical shorthands & longhands
  borderInline: FAMILY_BORDER | FAMILY_INLINE_LOGICAL,
  borderInlineStart: FAMILY_BORDER | FAMILY_INLINE_LOGICAL,
  borderInlineEnd: FAMILY_BORDER | FAMILY_INLINE_LOGICAL,
  borderInlineWidth: FAMILY_BORDER | FAMILY_INLINE_LOGICAL,
  borderInlineStyle: FAMILY_BORDER | FAMILY_INLINE_LOGICAL,
  borderInlineColor: FAMILY_BORDER | FAMILY_INLINE_LOGICAL,
  borderInlineStartWidth: FAMILY_BORDER | FAMILY_INLINE_LOGICAL,
  borderInlineStartStyle: FAMILY_BORDER | FAMILY_INLINE_LOGICAL,
  borderInlineStartColor: FAMILY_BORDER | FAMILY_INLINE_LOGICAL,
  borderInlineEndWidth: FAMILY_BORDER | FAMILY_INLINE_LOGICAL,
  borderInlineEndStyle: FAMILY_BORDER | FAMILY_INLINE_LOGICAL,
  borderInlineEndColor: FAMILY_BORDER | FAMILY_INLINE_LOGICAL,
  borderBlock: FAMILY_BORDER,
  borderBlockStart: FAMILY_BORDER,
  borderBlockEnd: FAMILY_BORDER,
  borderBlockWidth: FAMILY_BORDER,
  borderBlockStyle: FAMILY_BORDER,
  borderBlockColor: FAMILY_BORDER,
  borderBlockStartWidth: FAMILY_BORDER,
  borderBlockStartStyle: FAMILY_BORDER,
  borderBlockStartColor: FAMILY_BORDER,
  borderBlockEndWidth: FAMILY_BORDER,
  borderBlockEndStyle: FAMILY_BORDER,
  borderBlockEndColor: FAMILY_BORDER,

  // Border-radius logical corners (all four flip inline in RTL)
  borderStartStartRadius: FAMILY_BORDER_RADIUS | FAMILY_INLINE_LOGICAL,
  borderStartEndRadius: FAMILY_BORDER_RADIUS | FAMILY_INLINE_LOGICAL,
  borderEndStartRadius: FAMILY_BORDER_RADIUS | FAMILY_INLINE_LOGICAL,
  borderEndEndRadius: FAMILY_BORDER_RADIUS | FAMILY_INLINE_LOGICAL,

  // Scroll margin & scroll padding logical shorthands & longhands
  scrollMarginInline: FAMILY_SCROLL_MARGIN | FAMILY_INLINE_LOGICAL,
  scrollMarginInlineStart: FAMILY_SCROLL_MARGIN | FAMILY_INLINE_LOGICAL,
  scrollMarginInlineEnd: FAMILY_SCROLL_MARGIN | FAMILY_INLINE_LOGICAL,
  scrollMarginBlock: FAMILY_SCROLL_MARGIN,
  scrollMarginBlockStart: FAMILY_SCROLL_MARGIN,
  scrollMarginBlockEnd: FAMILY_SCROLL_MARGIN,
  scrollPaddingInline: FAMILY_SCROLL_PADDING | FAMILY_INLINE_LOGICAL,
  scrollPaddingInlineStart: FAMILY_SCROLL_PADDING | FAMILY_INLINE_LOGICAL,
  scrollPaddingInlineEnd: FAMILY_SCROLL_PADDING | FAMILY_INLINE_LOGICAL,
  scrollPaddingBlock: FAMILY_SCROLL_PADDING,
  scrollPaddingBlockStart: FAMILY_SCROLL_PADDING,
  scrollPaddingBlockEnd: FAMILY_SCROLL_PADDING,
});

// Physical & RN-shorthand keys that share cascade slots with a logical property family.
// When an inline style object contains any logical property in a family, sibling keys from that
// family are routed into the same `style` attribute in exact JS object key order so later
// declarations always win over earlier ones (matching CSS Cascade & Chromium).
const PHYSICAL_FAMILY_MASK = Object.assign(Object.create(null), {
  padding: FAMILY_PADDING,
  paddingTop: FAMILY_PADDING,
  paddingRight: FAMILY_PADDING,
  paddingBottom: FAMILY_PADDING,
  paddingLeft: FAMILY_PADDING,
  paddingHorizontal: FAMILY_PADDING,
  paddingVertical: FAMILY_PADDING,

  margin: FAMILY_MARGIN,
  marginTop: FAMILY_MARGIN,
  marginRight: FAMILY_MARGIN,
  marginBottom: FAMILY_MARGIN,
  marginLeft: FAMILY_MARGIN,
  marginHorizontal: FAMILY_MARGIN,
  marginVertical: FAMILY_MARGIN,

  inset: FAMILY_INSET,
  top: FAMILY_INSET,
  right: FAMILY_INSET,
  bottom: FAMILY_INSET,
  left: FAMILY_INSET,

  width: FAMILY_SIZE,
  height: FAMILY_SIZE,
  minWidth: FAMILY_SIZE,
  maxWidth: FAMILY_SIZE,
  minHeight: FAMILY_SIZE,
  maxHeight: FAMILY_SIZE,

  border: FAMILY_BORDER,
  borderWidth: FAMILY_BORDER,
  borderStyle: FAMILY_BORDER,
  borderColor: FAMILY_BORDER,
  borderTop: FAMILY_BORDER,
  borderRight: FAMILY_BORDER,
  borderBottom: FAMILY_BORDER,
  borderLeft: FAMILY_BORDER,
  borderTopWidth: FAMILY_BORDER,
  borderRightWidth: FAMILY_BORDER,
  borderBottomWidth: FAMILY_BORDER,
  borderLeftWidth: FAMILY_BORDER,
  borderTopStyle: FAMILY_BORDER,
  borderRightStyle: FAMILY_BORDER,
  borderBottomStyle: FAMILY_BORDER,
  borderLeftStyle: FAMILY_BORDER,
  borderTopColor: FAMILY_BORDER,
  borderRightColor: FAMILY_BORDER,
  borderBottomColor: FAMILY_BORDER,
  borderLeftColor: FAMILY_BORDER,

  borderRadius: FAMILY_BORDER_RADIUS,
  borderTopLeftRadius: FAMILY_BORDER_RADIUS,
  borderTopRightRadius: FAMILY_BORDER_RADIUS,
  borderBottomRightRadius: FAMILY_BORDER_RADIUS,
  borderBottomLeftRadius: FAMILY_BORDER_RADIUS,

  scrollMargin: FAMILY_SCROLL_MARGIN,
  scrollMarginTop: FAMILY_SCROLL_MARGIN,
  scrollMarginRight: FAMILY_SCROLL_MARGIN,
  scrollMarginBottom: FAMILY_SCROLL_MARGIN,
  scrollMarginLeft: FAMILY_SCROLL_MARGIN,

  scrollPadding: FAMILY_SCROLL_PADDING,
  scrollPaddingTop: FAMILY_SCROLL_PADDING,
  scrollPaddingRight: FAMILY_SCROLL_PADDING,
  scrollPaddingBottom: FAMILY_SCROLL_PADDING,
  scrollPaddingLeft: FAMILY_SCROLL_PADDING,
});

const PHYSICAL_BORDER_COLOR_KEYS = new Set([
  'borderColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
]);

const NON_DIMENSION_KEYS = new Set([
  'direction',
  'border',
  'borderTop',
  'borderRight',
  'borderBottom',
  'borderLeft',
  'borderInline',
  'borderInlineStart',
  'borderInlineEnd',
  'borderBlock',
  'borderBlockStart',
  'borderBlockEnd',
  'borderStyle',
  'borderTopStyle',
  'borderRightStyle',
  'borderBottomStyle',
  'borderLeftStyle',
  'borderInlineStyle',
  'borderInlineStartStyle',
  'borderInlineEndStyle',
  'borderBlockStyle',
  'borderBlockStartStyle',
  'borderBlockEndStyle',
  'borderColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'borderInlineColor',
  'borderInlineStartColor',
  'borderInlineEndColor',
  'borderBlockColor',
  'borderBlockStartColor',
  'borderBlockEndColor',
]);

const BORDER_SHORTHAND_KEYS = new Set([
  'border',
  'borderTop',
  'borderRight',
  'borderBottom',
  'borderLeft',
  'borderInline',
  'borderInlineStart',
  'borderInlineEnd',
  'borderBlock',
  'borderBlockStart',
  'borderBlockEnd',
]);

function normalizeStyleKey(key) {
  if (!key.includes('-') || key.startsWith('--')) return key;
  return key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

/** True when `k` (camelCase or PascalCase Webkit*) is a `bake-css`-supported CSS logical property. */
export function isLogicalStyleKey(k) {
  return LOGICAL_PROP_MASK[k] !== undefined;
}

/**
 * Compute the families that must be serialized as CSS in declaration order. A physical border
 * shorthand also resets every side, so its longhands cannot travel as separate numeric styles.
 */
export function logicalFamilyMask(obj) {
  if (!obj || typeof obj !== 'object') return 0;
  let mask = 0;
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const rawKey = keys[i];
    const v = obj[rawKey];
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) continue;
    const key = normalizeStyleKey(rawKey);
    const bit = key === 'border' ? FAMILY_BORDER : LOGICAL_PROP_MASK[key];
    if (bit !== undefined) mask |= bit;
  }
  return mask;
}

/**
 * True when property `k` (already normalized by `styleKey`) must be delegated to the `style`
 * attribute (and skipped from direct numeric `STYLE_KEY` entries) for the active `mask`.
 */
export function isDelegatedByLogicalMask(k, mask) {
  if (mask === 0) return false;
  if (k === 'direction') return (mask & FAMILY_INLINE_LOGICAL) !== 0;
  const logicalBit = LOGICAL_PROP_MASK[k];
  if (logicalBit !== undefined) return (logicalBit & mask) !== 0;
  const physicalBit = PHYSICAL_FAMILY_MASK[k];
  return physicalBit !== undefined && (physicalBit & mask) !== 0;
}

function formatArgbNumber(v) {
  const u = v >>> 0;
  const a = (u >>> 24) & 0xff;
  const r = (u >>> 16) & 0xff;
  const g = (u >>> 8) & 0xff;
  const b = u & 0xff;
  return a === 255 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${+(a / 255).toFixed(4)})`;
}

/**
 * Format a delegated inline style value `(k, v)` to a CSS value string, or `null` when invalid
 * (booleans, non-finite numbers, empty strings, or numeric values on keyword/color-only CSS keys).
 */
export function formatDelegatedCssValue(k, v) {
  if (typeof v === 'string') {
    const trimmed = v.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    if (k === 'direction') {
      return v === 1 ? 'rtl' : v === 0 ? 'ltr' : null;
    }
    if (PHYSICAL_BORDER_COLOR_KEYS.has(k)) {
      return formatArgbNumber(v);
    }
    if (BORDER_SHORTHAND_KEYS.has(k)) {
      return v === 0 ? '0' : null;
    }
    if (NON_DIMENSION_KEYS.has(k)) {
      return null;
    }
    return v === 0 ? '0' : `${v}px`;
  }
  return null;
}

/**
 * Serialize one delegated property `(k, v)` into CSS declaration text (semicolon-terminated),
 * expanding RN axis shorthands (`paddingHorizontal`, `marginVertical`, ...) into standard CSS.
 */
export function serializeDelegatedStyleDecl(k, v, toCssPropName) {
  const formatted = formatDelegatedCssValue(k, v);
  if (formatted === null) return '';
  if (k === 'paddingHorizontal') return `padding-left:${formatted};padding-right:${formatted};`;
  if (k === 'paddingVertical') return `padding-top:${formatted};padding-bottom:${formatted};`;
  if (k === 'marginHorizontal') return `margin-left:${formatted};margin-right:${formatted};`;
  if (k === 'marginVertical') return `margin-top:${formatted};margin-bottom:${formatted};`;
  return `${toCssPropName(k)}:${formatted};`;
}
