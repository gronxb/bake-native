import { parseCssInlineString } from '../css-var-validation.js';
import { getStyleOverlay } from '../direct-style.js';
import { CSS_FN_RE, encodeExtraInlineCssWithDeps, styleKey } from './extra-css.js';
import { isDelegatedByLogicalMask, logicalFamilyMask } from './logical-props.js';
import { COLOR_KEYS, encodeColorEntry, parseColor, tryParseColor } from './style-color.js';
import { encodeLineHeightEntry } from './style-line-height.js';
import { encodeTransform as encodeTransformEntries, encodeTransformFallbackCss } from './style-transform.js';
export { parseColor, parseCssInlineString, tryParseColor };
import {
  STYLE_KEY_NAMES,
  UNIT_AUTO,
  UNIT_DEG,
  UNIT_EM,
  UNIT_FR,
  UNIT_PERCENT,
  UNIT_POINT,
  UNIT_RAD,
  UNIT_REM,
  UNIT_VH,
  UNIT_VW,
} from './schema.js';
export * from './schema.js';
export { TAG_ID, CUSTOM_TYPE, TEXT_TAG_SET, resolveTag, resolveSignalTag } from './tags.js';

export const STYLE_KEY = Object.create(null);
for (let i = 0; i < STYLE_KEY_NAMES.length; i++) {
  STYLE_KEY[STYLE_KEY_NAMES[i]] = i;
}

export function parseDim(val) {
  if (typeof val === 'number') return { value: val, unit: UNIT_POINT };
  if (typeof val === 'string') {
    const len = val.length;
    if (len === 0) return null;
    // Fast path for already-trimmed lowercase strings without CSS functions
    const first = val.charCodeAt(0);
    const last = val.charCodeAt(len - 1);
    if (first > 32 && last > 32 && val.indexOf('(') === -1) {
      if (last === 37) {
        // '%'
        const n = Number(val.slice(0, -1));
        return !Number.isNaN(n) ? { value: n, unit: UNIT_PERCENT } : null;
      }
      if (last === 120 && len > 2 && val.charCodeAt(len - 2) === 112) {
        // 'px'
        const n = Number(val.slice(0, -2));
        return !Number.isNaN(n) ? { value: n, unit: UNIT_POINT } : null;
      }
      if (last === 109 && len > 3 && val.charCodeAt(len - 2) === 101 && val.charCodeAt(len - 3) === 114) {
        // 'rem'
        const n = Number(val.slice(0, -3));
        return !Number.isNaN(n) ? { value: n, unit: UNIT_REM } : null;
      }
      if (val === 'auto') return { value: 0, unit: UNIT_AUTO };
    }
    const s = val.trim().toLowerCase();
    if (!s || s.includes('(')) return null;
    if (s === 'auto') return { value: 0, unit: UNIT_AUTO };
    if (s.endsWith('%')) {
      const n = Number(s.slice(0, -1));
      return !Number.isNaN(n) ? { value: n, unit: UNIT_PERCENT } : null;
    }
    if (s.endsWith('px')) {
      const n = Number(s.slice(0, -2));
      return !Number.isNaN(n) ? { value: n, unit: UNIT_POINT } : null;
    }
    if (s.endsWith('dvw') || s.endsWith('svw') || s.endsWith('lvw')) {
      const n = Number(s.slice(0, -3));
      return !Number.isNaN(n) ? { value: n, unit: UNIT_VW } : null;
    }
    if (s.endsWith('dvh') || s.endsWith('svh') || s.endsWith('lvh')) {
      const n = Number(s.slice(0, -3));
      return !Number.isNaN(n) ? { value: n, unit: UNIT_VH } : null;
    }
    if (s.endsWith('vw')) {
      const n = Number(s.slice(0, -2));
      return !Number.isNaN(n) ? { value: n, unit: UNIT_VW } : null;
    }
    if (s.endsWith('vh')) {
      const n = Number(s.slice(0, -2));
      return !Number.isNaN(n) ? { value: n, unit: UNIT_VH } : null;
    }
    if (s.endsWith('rem')) {
      const n = Number(s.slice(0, -3));
      return !Number.isNaN(n) ? { value: n, unit: UNIT_REM } : null;
    }
    if (s.endsWith('em')) {
      const n = Number(s.slice(0, -2));
      return !Number.isNaN(n) ? { value: n, unit: UNIT_EM } : null;
    }
    const n = Number(s);
    if (!Number.isNaN(n)) return { value: n, unit: UNIT_POINT };
  }
  return null;
}

function parseAngle(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? { value: val, unit: UNIT_DEG } : null;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (!s) return null;
    if (s.endsWith('grad')) {
      const body = s.slice(0, -4).trim();
      if (!body) return null;
      const n = Number(body);
      return Number.isFinite(n) ? { value: n * 0.9, unit: UNIT_DEG } : null;
    }
    if (s.endsWith('rad')) {
      const body = s.slice(0, -3).trim();
      if (!body) return null;
      const n = Number(body);
      return Number.isFinite(n) ? { value: n, unit: UNIT_RAD } : null;
    }
    if (s.endsWith('deg')) {
      const body = s.slice(0, -3).trim();
      if (!body) return null;
      const n = Number(body);
      return Number.isFinite(n) ? { value: n, unit: UNIT_DEG } : null;
    }
    if (s.endsWith('turn')) {
      const body = s.slice(0, -4).trim();
      if (!body) return null;
      const n = Number(body);
      return Number.isFinite(n) ? { value: n * 360, unit: UNIT_DEG } : null;
    }
    const n = Number(s);
    return Number.isFinite(n) ? { value: n, unit: UNIT_DEG } : null;
  }
  return null;
}

const ENUM_TABLES = {
  display: {
    flex: 0,
    block: 1,
    grid: 2,
    none: 3,
    inline: 4,
    'inline-block': 5,
    'inline-flex': 6,
    contents: 7,
  },
  boxSizing: { 'content-box': 0, 'border-box': 1 },
  direction: { ltr: 0, rtl: 1 },
  flexDirection: { row: 0, column: 1, 'row-reverse': 2, 'column-reverse': 3 },
  flexWrap: { nowrap: 0, wrap: 1, 'wrap-reverse': 2 },
  alignItems: { stretch: 0, 'flex-start': 1, start: 1, 'flex-end': 2, end: 2, center: 3, baseline: 4 },
  alignSelf: { auto: 0, stretch: 1, 'flex-start': 2, start: 2, 'flex-end': 3, end: 3, center: 4, baseline: 5 },
  alignContent: {
    normal: 0,
    'flex-start': 1,
    start: 1,
    'flex-end': 2,
    end: 2,
    center: 3,
    'space-between': 4,
    'space-around': 5,
    'space-evenly': 6,
    stretch: 7,
  },
  justifyContent: {
    'flex-start': 0,
    start: 0,
    'flex-end': 1,
    end: 1,
    center: 2,
    'space-between': 3,
    'space-around': 4,
    'space-evenly': 5,
  },
  justifySelf: {
    auto: 0,
    stretch: 1,
    'flex-start': 2,
    start: 2,
    'flex-end': 3,
    end: 3,
    center: 4,
    baseline: 5,
    'first baseline': 5,
    normal: 6,
    'last baseline': 7,
    'last-baseline': 7,
    'self-start': 8,
    'self-end': 9,
    left: 10,
    right: 11,
  },
  position: { relative: 0, static: 0, absolute: 1, fixed: 2, sticky: 3 },
  overflow: { visible: 0, hidden: 1, clip: 1, scroll: 2, auto: 2 },
  overflowX: { visible: 0, hidden: 1, clip: 1, scroll: 2, auto: 2 },
  overflowY: { visible: 0, hidden: 1, clip: 1, scroll: 2, auto: 2 },
  visibility: { visible: 0, hidden: 1, collapse: 1 },
  borderCurve: { circular: 0, continuous: 1 },
  borderStyle: { solid: 0, dashed: 1, dotted: 2, none: 3 },
  pointerEvents: { auto: 0, none: 1, 'box-none': 2, 'box-only': 3 },
  cursor: { auto: 0, default: 0, pointer: 1, text: 2, 'not-allowed': 3 },
  objectFit: { cover: 0, contain: 1, fill: 2, stretch: 2, none: 3, 'scale-down': 4 },
  fontStyle: { normal: 0, italic: 1 },
  textAlign: { auto: 0, left: 0, start: 0, center: 1, right: 2, end: 2, justify: 3 },
  textTransform: { none: 0, uppercase: 1, lowercase: 2, capitalize: 3 },
  whiteSpace: { normal: 0, nowrap: 1, pre: 2, 'pre-wrap': 3, 'pre-line': 4 },
  wordBreak: { normal: 0, 'break-all': 1, 'keep-all': 2 },
  overflowWrap: { normal: 0, 'break-word': 1, anywhere: 2 },
  textOverflow: { clip: 0, ellipsis: 1 },
  gridAutoFlow: { row: 0, column: 1, 'row dense': 2, 'column dense': 3 },
};

const FONT_WEIGHT_MAP = {
  normal: 400,
  bold: 700,
  100: 100,
  200: 200,
  300: 300,
  400: 400,
  500: 500,
  600: 600,
  700: 700,
  800: 800,
  900: 900,
};

/**
 * Flatten an RN style object or arbitrarily nested style array (skipping falsy entries).
 * Matches `StyleSheet.flatten`.
 */
export function flattenStyle(style, out = {}) {
  if (!style) return out;
  if (Array.isArray(style)) {
    for (let i = 0; i < style.length; i++) {
      flattenStyle(style[i], out);
    }
    return out;
  }
  if (typeof style === 'object') {
    const keys = Object.keys(style);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = style[k];
      if (v !== undefined) {
        if (k in out) delete out[k];
        out[k] = v;
      }
    }
  }
  return out;
}

const TRANSFORM_DEPS = {
  styleKey: STYLE_KEY,
  parseDim,
  parseAngle,
  unitPoint: UNIT_POINT,
  unitDeg: UNIT_DEG,
};

function encodeTransform(transform, map) {
  encodeTransformEntries(transform, map, TRANSFORM_DEPS);
}

const EXTRA_CSS_DEPS = {
  flattenStyle,
  getStyleOverlay,
  tryParseColor,
  encodeTransformFallbackCss: (transform) => encodeTransformFallbackCss(transform, TRANSFORM_DEPS),
};

const LINE_HEIGHT_UNITS = {
  unitPoint: UNIT_POINT,
  unitPercent: UNIT_PERCENT,
  unitAuto: UNIT_AUTO,
  unitFr: UNIT_FR,
  unitVw: UNIT_VW,
  unitVh: UNIT_VH,
  unitEm: UNIT_EM,
  unitRem: UNIT_REM,
};

/**
 * Extract inline CSS declarations that cannot be represented as a single numeric `(value, unit)`
 * style entry (e.g. `env(...)`, `var(...)`, `calc(...)`, `max(...)`, `min(...)`, `clamp(...)`,
 * `anchor(...)`, CSS custom properties `--*`, gradients, transitions, animations, line-clamp).
 * Returns a semicolon-terminated CSS declaration string suitable for `bn.attr(h, 'style', cssText)`,
 * or `''` when all properties are handled by direct numeric styles.
 */
export function encodeExtraInlineCss(style) {
  return encodeExtraInlineCssWithDeps(style, EXTRA_CSS_DEPS);
}

const frozenStyleMapCache = new WeakMap();
const frozenMayHaveExtra = new WeakSet();

function getFrozenStyleMap(style) {
  let cached = frozenStyleMapCache.get(style);
  if (!cached) {
    cached = new Map();
    if (encodePlainStyleObject(style, cached)) frozenMayHaveExtra.add(style);
    frozenStyleMapCache.set(style, cached);
  }
  return cached;
}

/**
 * Encode a single non-shorthand style property `(k, v)` into `{ keyId, value, unit }` or null.
 * Used by Signal Engine fast overlay updates (`[sheetStyle, { backgroundColor: color }]`).
 */
function encodeSingleStyleProp(k, v) {
  if (v === undefined || v === null) return null;
  if (
    k === 'transform' ||
    k === 'background' ||
    k === 'shadowOffset' ||
    k === 'textDecorationLine' ||
    k === 'textDecoration'
  )
    return null;
  if (k === 'flex' && typeof v === 'string') return null;
  if (k === 'fontWeight') {
    const w = typeof v === 'number' ? v : (FONT_WEIGHT_MAP[String(v).toLowerCase()] ?? parseInt(String(v), 10));
    return !Number.isNaN(w) ? { keyId: STYLE_KEY.fontWeight, value: w, unit: UNIT_POINT } : null;
  }
  if (k === 'lineHeight') {
    const lh = encodeLineHeightEntry(v, LINE_HEIGHT_UNITS);
    return lh !== null ? { keyId: STYLE_KEY.lineHeight, value: lh.value, unit: lh.unit } : null;
  }
  if (k === 'resizeMode') {
    const code = ENUM_TABLES.objectFit[String(v).toLowerCase()];
    return code !== undefined ? { keyId: STYLE_KEY.objectFit, value: code, unit: UNIT_POINT } : null;
  }
  const keyId = STYLE_KEY[k];
  if (keyId === undefined) return null;
  if (COLOR_KEYS.has(k)) {
    const c = encodeColorEntry(v, UNIT_POINT, UNIT_AUTO);
    return c !== null ? { keyId, value: c.value, unit: c.unit } : null;
  }
  if (k in ENUM_TABLES) {
    const code = typeof v === 'number' ? v : ENUM_TABLES[k][String(v).toLowerCase()];
    return code !== undefined ? { keyId, value: code, unit: UNIT_POINT } : null;
  }
  const d = parseDim(v);
  return d ? { keyId, value: d.value, unit: d.unit } : null;
}

function encodeOneStyleObject(obj, map) {
  if (!obj) return false;
  if (typeof obj === 'string') {
    return encodeOneStyleObject(parseCssInlineString(obj), map);
  }
  if (typeof obj !== 'object') return false;
  if (Array.isArray(obj)) {
    const flat = flattenStyle(obj, {});
    return encodePlainStyleObject(flat, map);
  }
  const cachedHit = frozenStyleMapCache.get(obj);
  if (cachedHit !== undefined) {
    for (const [k, v] of cachedHit) map.set(k, v);
    return frozenMayHaveExtra.has(obj);
  }
  const overlay = getStyleOverlay(obj);
  if (
    overlay &&
    styleKey(overlay.key) !== 'transform' &&
    logicalFamilyMask(obj) === 0 &&
    logicalFamilyMask(overlay.base) === 0
  ) {
    const cached = getFrozenStyleMap(overlay.base);
    for (const [k, v] of cached) map.set(k, v);
    const baseExtra = frozenMayHaveExtra.has(overlay.base);
    const single = encodeSingleStyleProp(styleKey(overlay.key), overlay.val);
    if (single !== null) {
      map.set(single.keyId, { value: single.value, unit: single.unit });
      return baseExtra;
    }
    return encodePlainStyleObject({ [overlay.key]: overlay.val }, map) || baseExtra;
  }
  if (Object.isFrozen(obj)) {
    const cached = getFrozenStyleMap(obj);
    for (const [k, v] of cached) map.set(k, v);
    return frozenMayHaveExtra.has(obj);
  }
  return encodePlainStyleObject(obj, map);
}

function parseBoxShorthand(val) {
  const single = parseDim(val);
  if (single) return [single, single, single, single];
  if (typeof val !== 'string' || val.includes('(')) return null;
  const parts = val.trim().split(/\s+/);
  if (parts.length < 2 || parts.length > 4) return null;
  const dims = [];
  for (let i = 0; i < parts.length; i++) {
    const d = parseDim(parts[i]);
    if (!d) return null;
    dims.push(d);
  }
  if (dims.length === 2) return [dims[0], dims[1], dims[0], dims[1]];
  if (dims.length === 3) return [dims[0], dims[1], dims[2], dims[1]];
  return [dims[0], dims[1], dims[2], dims[3]];
}

function parseFlexShorthand(val, map) {
  if (typeof val !== 'string' || val.includes('(')) return false;
  const trimmed = val.trim().toLowerCase();
  if (!trimmed) return false;
  if (trimmed === 'none') {
    map.set(STYLE_KEY.flexGrow, { value: 0, unit: UNIT_POINT });
    map.set(STYLE_KEY.flexShrink, { value: 0, unit: UNIT_POINT });
    map.set(STYLE_KEY.flexBasis, { value: 0, unit: UNIT_AUTO });
    return true;
  }
  if (trimmed === 'auto') {
    map.set(STYLE_KEY.flexGrow, { value: 1, unit: UNIT_POINT });
    map.set(STYLE_KEY.flexShrink, { value: 1, unit: UNIT_POINT });
    map.set(STYLE_KEY.flexBasis, { value: 0, unit: UNIT_AUTO });
    return true;
  }
  if (trimmed === 'initial') {
    map.set(STYLE_KEY.flexGrow, { value: 0, unit: UNIT_POINT });
    map.set(STYLE_KEY.flexShrink, { value: 1, unit: UNIT_POINT });
    map.set(STYLE_KEY.flexBasis, { value: 0, unit: UNIT_AUTO });
    return true;
  }
  const parts = trimmed.split(/\s+/);
  const isBareNumber = (s) => /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s);
  if (parts.length === 1) {
    if (isBareNumber(parts[0])) {
      map.set(STYLE_KEY.flex, { value: Number(parts[0]), unit: UNIT_POINT });
      return true;
    }
    const basis = parseDim(parts[0]);
    if (!basis) return false;
    map.set(STYLE_KEY.flexGrow, { value: 1, unit: UNIT_POINT });
    map.set(STYLE_KEY.flexShrink, { value: 1, unit: UNIT_POINT });
    map.set(STYLE_KEY.flexBasis, basis);
    return true;
  }
  if (parts.length === 2 && isBareNumber(parts[0])) {
    const grow = Number(parts[0]);
    if (isBareNumber(parts[1])) {
      map.set(STYLE_KEY.flexGrow, { value: grow, unit: UNIT_POINT });
      map.set(STYLE_KEY.flexShrink, { value: Number(parts[1]), unit: UNIT_POINT });
      map.set(STYLE_KEY.flexBasis, { value: 0, unit: UNIT_POINT });
      return true;
    }
    const basis = parseDim(parts[1]);
    if (!basis) return false;
    map.set(STYLE_KEY.flexGrow, { value: grow, unit: UNIT_POINT });
    map.set(STYLE_KEY.flexShrink, { value: 1, unit: UNIT_POINT });
    map.set(STYLE_KEY.flexBasis, basis);
    return true;
  }
  if (parts.length === 3 && isBareNumber(parts[0]) && isBareNumber(parts[1])) {
    const basis = parseDim(parts[2]);
    if (!basis) return false;
    map.set(STYLE_KEY.flexGrow, { value: Number(parts[0]), unit: UNIT_POINT });
    map.set(STYLE_KEY.flexShrink, { value: Number(parts[1]), unit: UNIT_POINT });
    map.set(STYLE_KEY.flexBasis, basis);
    return true;
  }
  return false;
}

function encodePlainStyleObject(obj, map) {
  const logicalMask = logicalFamilyMask(obj);
  let mayHaveExtra = logicalMask !== 0;
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const k = styleKey(keys[i]);
    const v = obj[keys[i]];
    if (v === undefined || v === null) continue;
    if (logicalMask !== 0 && isDelegatedByLogicalMask(k, logicalMask)) continue;

    // RN / CSS shorthands
    if (k === 'padding') {
      const box = parseBoxShorthand(v);
      if (box) {
        map.set(STYLE_KEY.paddingTop, box[0]);
        map.set(STYLE_KEY.paddingRight, box[1]);
        map.set(STYLE_KEY.paddingBottom, box[2]);
        map.set(STYLE_KEY.paddingLeft, box[3]);
      } else if (typeof v === 'string') {
        mayHaveExtra = true;
      }
      continue;
    }
    if (k === 'paddingHorizontal') {
      const d = parseDim(v);
      if (d) {
        map.set(STYLE_KEY.paddingLeft, d);
        map.set(STYLE_KEY.paddingRight, d);
      } else if (typeof v === 'string') {
        mayHaveExtra = true;
      }
      continue;
    }
    if (k === 'paddingVertical') {
      const d = parseDim(v);
      if (d) {
        map.set(STYLE_KEY.paddingTop, d);
        map.set(STYLE_KEY.paddingBottom, d);
      } else if (typeof v === 'string') {
        mayHaveExtra = true;
      }
      continue;
    }
    if (k === 'margin') {
      const box = parseBoxShorthand(v);
      if (box) {
        map.set(STYLE_KEY.marginTop, box[0]);
        map.set(STYLE_KEY.marginRight, box[1]);
        map.set(STYLE_KEY.marginBottom, box[2]);
        map.set(STYLE_KEY.marginLeft, box[3]);
      } else if (typeof v === 'string') {
        mayHaveExtra = true;
      }
      continue;
    }
    if (k === 'marginHorizontal') {
      const d = parseDim(v);
      if (d) {
        map.set(STYLE_KEY.marginLeft, d);
        map.set(STYLE_KEY.marginRight, d);
      } else if (typeof v === 'string') {
        mayHaveExtra = true;
      }
      continue;
    }
    if (k === 'marginVertical') {
      const d = parseDim(v);
      if (d) {
        map.set(STYLE_KEY.marginTop, d);
        map.set(STYLE_KEY.marginBottom, d);
      } else if (typeof v === 'string') {
        mayHaveExtra = true;
      }
      continue;
    }
    if (k === 'inset') {
      const box = parseBoxShorthand(v);
      if (box) {
        map.set(STYLE_KEY.top, box[0]);
        map.set(STYLE_KEY.right, box[1]);
        map.set(STYLE_KEY.bottom, box[2]);
        map.set(STYLE_KEY.left, box[3]);
      } else if (typeof v === 'string') {
        mayHaveExtra = true;
      }
      continue;
    }
    if (k === 'flex' && typeof v === 'string') {
      if (!parseFlexShorthand(v, map)) mayHaveExtra = true;
      continue;
    }
    if (k === 'shadowOffset' && typeof v === 'object') {
      if (v.width !== undefined) {
        map.set(STYLE_KEY.shadowOffsetX, { value: Number(v.width), unit: UNIT_POINT });
      }
      if (v.height !== undefined) {
        map.set(STYLE_KEY.shadowOffsetY, { value: Number(v.height), unit: UNIT_POINT });
      }
      continue;
    }
    if (k === 'transform') {
      encodeTransform(v, map);
      if (v && v._pure !== 1) mayHaveExtra = true;
      continue;
    }
    if (k === 'resizeMode') {
      const code = ENUM_TABLES.objectFit[String(v).toLowerCase()];
      if (code !== undefined) map.set(STYLE_KEY.objectFit, { value: code, unit: UNIT_POINT });
      continue;
    }
    if (k === 'textDecorationLine' || k === 'textDecoration') {
      const s = String(v).toLowerCase();
      let mask = 0;
      if (s.includes('underline')) mask |= 1;
      if (s.includes('line-through')) mask |= 2;
      if (s.includes('overline')) mask |= 4;
      map.set(STYLE_KEY.textDecoration, { value: mask, unit: UNIT_POINT });
      continue;
    }
    if (k === 'background') {
      if (typeof v === 'string') {
        const lower = v.trim().toLowerCase();
        if (!lower.includes('gradient') && !lower.includes('url(') && !CSS_FN_RE.test(lower)) {
          const c = encodeColorEntry(v, UNIT_POINT, UNIT_AUTO);
          if (c !== null) {
            map.set(STYLE_KEY.backgroundColor, c);
            continue;
          }
        }
        mayHaveExtra = true;
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        map.set(STYLE_KEY.backgroundColor, { value: v >>> 0, unit: UNIT_POINT });
      }
      continue;
    }
    if (k === 'fontWeight') {
      const w = typeof v === 'number' ? v : (FONT_WEIGHT_MAP[String(v).toLowerCase()] ?? parseInt(String(v), 10));
      if (!Number.isNaN(w)) map.set(STYLE_KEY.fontWeight, { value: w, unit: UNIT_POINT });
      else if (typeof v === 'string') mayHaveExtra = true;
      continue;
    }
    if (k === 'lineHeight') {
      const lh = encodeLineHeightEntry(v, LINE_HEIGHT_UNITS);
      if (lh !== null) map.set(STYLE_KEY.lineHeight, lh);
      else if (typeof v === 'string') mayHaveExtra = true;
      continue;
    }

    const keyId = STYLE_KEY[k];
    if (keyId === undefined) {
      mayHaveExtra = true;
      continue;
    }

    if (COLOR_KEYS.has(k)) {
      const c = encodeColorEntry(v, UNIT_POINT, UNIT_AUTO);
      if (c !== null) map.set(keyId, c);
      else if (typeof v === 'string') mayHaveExtra = true;
      continue;
    }
    if (k in ENUM_TABLES) {
      const code = typeof v === 'number' ? v : ENUM_TABLES[k][String(v).toLowerCase()];
      if (code !== undefined) {
        map.set(keyId, { value: code, unit: UNIT_POINT });
      } else if (typeof v === 'string') {
        mayHaveExtra = true;
      }
      continue;
    }
    const d = parseDim(v);
    if (d) {
      map.set(keyId, d);
    } else if (typeof v === 'string') {
      mayHaveExtra = true;
    }
  }
  return mayHaveExtra;
}

/**
 * Encode `props.style` (object OR nested RN style array) plus top-level style-like props
 * (`numberOfLines`, `lineColor`, `listItemCount`, `listItemHeight`, `listHorizontal`, `listFlags`, `resizeMode`).
 * When `outMeta` is provided, sets `outMeta.mayHaveExtra` to `true` only if `props.style` contained
 * a property or value that could emit extra inline CSS declarations via `encodeExtraInlineCss`.
 */
export function encodePropsStyles(props, outMeta = null) {
  if (!props) {
    if (outMeta) outMeta.mayHaveExtra = false;
    return new Map();
  }
  // Zero-alloc fast path for frozen StyleSheet/constant style objects with no extra style props
  const style = props.style;
  if (
    style &&
    typeof style === 'object' &&
    !Array.isArray(style) &&
    props.numberOfLines == null &&
    props.lineColor == null &&
    props.resizeMode == null &&
    props.listItemCount == null &&
    props.listItemHeight == null &&
    props.listHorizontal == null &&
    props.listFlags == null
  ) {
    let cached = frozenStyleMapCache.get(style);
    if (cached !== undefined) {
      if (outMeta) outMeta.mayHaveExtra = frozenMayHaveExtra.has(style);
      return cached;
    }
    if (Object.isFrozen(style) && getStyleOverlay(style) === undefined) {
      cached = new Map();
      const extra = encodePlainStyleObject(style, cached);
      if (extra) frozenMayHaveExtra.add(style);
      frozenStyleMapCache.set(style, cached);
      if (outMeta) outMeta.mayHaveExtra = extra;
      return cached;
    }
  }
  const map = new Map();
  let mayHaveExtra = false;
  if (props.style) {
    mayHaveExtra = encodeOneStyleObject(props.style, map);
  }
  if (outMeta) outMeta.mayHaveExtra = mayHaveExtra;
  if (props.numberOfLines !== undefined && props.numberOfLines !== null) {
    map.set(STYLE_KEY.numberOfLines, { value: Number(props.numberOfLines), unit: UNIT_POINT });
  }
  if (props.lineColor !== undefined && props.lineColor !== null) {
    map.set(
      STYLE_KEY.lineColor,
      encodeColorEntry(props.lineColor, UNIT_POINT, UNIT_AUTO) ?? { value: 0, unit: UNIT_POINT },
    );
  }
  if (props.resizeMode !== undefined && props.resizeMode !== null) {
    const code = ENUM_TABLES.objectFit[String(props.resizeMode).toLowerCase()];
    if (code !== undefined) map.set(STYLE_KEY.objectFit, { value: code, unit: UNIT_POINT });
  }
  if (props.listItemCount !== undefined && props.listItemCount !== null) {
    map.set(STYLE_KEY.listItemCount, { value: Number(props.listItemCount), unit: UNIT_POINT });
  }
  if (props.listItemHeight !== undefined && props.listItemHeight !== null) {
    map.set(STYLE_KEY.listItemHeight, { value: Number(props.listItemHeight), unit: UNIT_POINT });
  }
  if (props.listHorizontal !== undefined && props.listHorizontal !== null) {
    map.set(STYLE_KEY.listHorizontal, { value: props.listHorizontal ? 1 : 0, unit: UNIT_POINT });
  }
  if (props.listFlags !== undefined && props.listFlags !== null) {
    map.set(STYLE_KEY.listFlags, { value: Number(props.listFlags), unit: UNIT_POINT });
  }
  return map;
}
