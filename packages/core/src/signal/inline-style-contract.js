// Single source of truth for BakeNative inline style encoding & fail-closed validation.
// Both the build-time compiler checks (`@bake-native/compiler`, `@bake-native/react`) and the
// native Signal runtime style encoder (`packages/core/src/signal/style-keys.js`) read these exact
// tables and parsers so build-time diagnostics and runtime encoding can never drift apart.

import { validateInlineCssVarValue } from '../css-var-validation.js';
import { BAKE_CSS_SUPPORTED_PROPS } from './bake-css-props.js';
import { CSS_FN_RE, RN_ONLY_NON_CSS_KEYS, isExtraCssTargetProp, styleKey, toCssPropName } from './extra-css.js';
import { formatDelegatedCssValue, isLogicalStyleKey } from './logical-props.js';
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
import { COLOR_KEYS, encodeColorEntry } from './style-color.js';
import { encodeLineHeightEntry } from './style-line-height.js';
import { encodeTransform as encodeTransformEntries, encodeTransformFallbackCss } from './style-transform.js';

export { BAKE_CSS_SUPPORTED_PROPS };

export const STYLE_KEY = Object.create(null);
for (let i = 0; i < STYLE_KEY_NAMES.length; i++) {
  STYLE_KEY[STYLE_KEY_NAMES[i]] = i;
}

/**
 * Schema keys present in `STYLE_KEY_NAMES` that do NOT have a working direct numeric/enum encoder
 * in `STYLE_KEY` (`justifyItems`, `outlineStyle`, `rotate` are routed cleanly through `extra-css`
 * into `bake-css`; `userSelect` is unsupported by `bake-css`).
 */
const NON_DIRECT_SCHEMA_KEYS = /* @__PURE__ */ new Set(['justifyItems', 'outlineStyle', 'userSelect', 'rotate']);

/** Schema keys that cannot be encoded on native targets (neither directly nor via `extra-css`). */
export const UNENCODABLE_SCHEMA_KEYS = /* @__PURE__ */ new Set(['userSelect']);

function nullMap(entries) {
  return Object.assign(Object.create(null), entries);
}

export const ENUM_TABLES = nullMap({
  display: nullMap({
    flex: 0,
    block: 1,
    grid: 2,
    none: 3,
    inline: 4,
    'inline-block': 5,
    'inline-flex': 6,
    contents: 7,
  }),
  boxSizing: nullMap({ 'content-box': 0, 'border-box': 1 }),
  direction: nullMap({ ltr: 0, rtl: 1 }),
  flexDirection: nullMap({ row: 0, column: 1, 'row-reverse': 2, 'column-reverse': 3 }),
  flexWrap: nullMap({ nowrap: 0, wrap: 1, 'wrap-reverse': 2 }),
  alignItems: nullMap({ stretch: 0, 'flex-start': 1, start: 1, 'flex-end': 2, end: 2, center: 3, baseline: 4 }),
  alignSelf: nullMap({ auto: 0, stretch: 1, 'flex-start': 2, start: 2, 'flex-end': 3, end: 3, center: 4, baseline: 5 }),
  alignContent: nullMap({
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
  }),
  justifyContent: nullMap({
    'flex-start': 0,
    start: 0,
    'flex-end': 1,
    end: 1,
    center: 2,
    'space-between': 3,
    'space-around': 4,
    'space-evenly': 5,
  }),
  justifySelf: nullMap({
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
  }),
  position: nullMap({ relative: 0, static: 0, absolute: 1, fixed: 2, sticky: 3 }),
  overflow: nullMap({ visible: 0, hidden: 1, clip: 1, scroll: 2, auto: 2 }),
  overflowX: nullMap({ visible: 0, hidden: 1, clip: 1, scroll: 2, auto: 2 }),
  overflowY: nullMap({ visible: 0, hidden: 1, clip: 1, scroll: 2, auto: 2 }),
  visibility: nullMap({ visible: 0, hidden: 1, collapse: 1 }),
  borderCurve: nullMap({ circular: 0, continuous: 1 }),
  borderStyle: nullMap({ solid: 0, dashed: 1, dotted: 2, none: 3 }),
  pointerEvents: nullMap({ auto: 0, none: 1, 'box-none': 2, 'box-only': 3 }),
  cursor: nullMap({ auto: 0, default: 0, pointer: 1, text: 2, 'not-allowed': 3 }),
  objectFit: nullMap({ cover: 0, contain: 1, fill: 2, stretch: 2, none: 3, 'scale-down': 4 }),
  fontStyle: nullMap({ normal: 0, italic: 1 }),
  textAlign: nullMap({ auto: 0, left: 0, start: 0, center: 1, right: 2, end: 2, justify: 3 }),
  textTransform: nullMap({ none: 0, uppercase: 1, lowercase: 2, capitalize: 3 }),
  whiteSpace: nullMap({ normal: 0, nowrap: 1, pre: 2, 'pre-wrap': 3, 'pre-line': 4 }),
  wordBreak: nullMap({ normal: 0, 'break-all': 1, 'keep-all': 2 }),
  overflowWrap: nullMap({ normal: 0, 'break-word': 1, anywhere: 2 }),
  textOverflow: nullMap({ clip: 0, ellipsis: 1 }),
  gridAutoFlow: nullMap({ row: 0, column: 1, 'row dense': 2, 'column dense': 3 }),
});

export const DIRECT_KIND_NONE = 0;
export const DIRECT_KIND_DIM = 1;
export const DIRECT_KIND_COLOR = 2;
export const DIRECT_KIND_ENUM = 3;

export const DIRECT_KEY_KIND = new Uint8Array(STYLE_KEY_NAMES.length);
export const ENUM_BY_ID = new Array(STYLE_KEY_NAMES.length);

for (let i = 0; i < STYLE_KEY_NAMES.length; i++) {
  const name = STYLE_KEY_NAMES[i];
  if (
    name === 'flex' ||
    name === 'fontWeight' ||
    name === 'lineHeight' ||
    name === 'textDecoration' ||
    NON_DIRECT_SCHEMA_KEYS.has(name)
  ) {
    DIRECT_KEY_KIND[i] = DIRECT_KIND_NONE;
  } else if (COLOR_KEYS.has(name)) {
    DIRECT_KEY_KIND[i] = DIRECT_KIND_COLOR;
  } else if (ENUM_TABLES[name] !== undefined) {
    DIRECT_KEY_KIND[i] = DIRECT_KIND_ENUM;
    ENUM_BY_ID[i] = ENUM_TABLES[name];
  } else {
    DIRECT_KEY_KIND[i] = DIRECT_KIND_DIM;
  }
}

export const FONT_WEIGHT_MAP = nullMap({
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
});

export const LINE_HEIGHT_UNITS = {
  unitPoint: UNIT_POINT,
  unitPercent: UNIT_PERCENT,
  unitAuto: UNIT_AUTO,
  unitFr: UNIT_FR,
  unitVw: UNIT_VW,
  unitVh: UNIT_VH,
  unitEm: UNIT_EM,
  unitRem: UNIT_REM,
};

export const INLINE_SHORTHAND_KEYS = /* @__PURE__ */ new Set([
  'padding',
  'paddingHorizontal',
  'paddingVertical',
  'margin',
  'marginHorizontal',
  'marginVertical',
  'inset',
  'flex',
  'shadowOffset',
  'transform',
  'resizeMode',
  'textDecorationLine',
  'textDecoration',
  'background',
  'fontWeight',
  'lineHeight',
]);

function parseFiniteSlice(s, endIdx) {
  if (endIdx <= 0 || s.charCodeAt(endIdx - 1) <= 32) return null;
  const n = Number(s.slice(0, endIdx));
  return Number.isFinite(n) ? n : null;
}

export function parseDim(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? { value: val, unit: UNIT_POINT } : null;
  if (typeof val === 'string') {
    const len = val.length;
    if (len === 0) return null;
    // Fast path for already-trimmed lowercase strings without CSS functions
    const first = val.charCodeAt(0);
    const last = val.charCodeAt(len - 1);
    if (first > 32 && last > 32 && val.indexOf('(') === -1) {
      if (last === 37 && len > 1) {
        const n = parseFiniteSlice(val, len - 1);
        return n !== null ? { value: n, unit: UNIT_PERCENT } : null;
      }
      if (last === 120 && len > 2 && val.charCodeAt(len - 2) === 112) {
        const n = parseFiniteSlice(val, len - 2);
        return n !== null ? { value: n, unit: UNIT_POINT } : null;
      }
      if (last === 109 && len > 3 && val.charCodeAt(len - 2) === 101 && val.charCodeAt(len - 3) === 114) {
        const n = parseFiniteSlice(val, len - 3);
        return n !== null ? { value: n, unit: UNIT_REM } : null;
      }
      if (val === 'auto') return { value: 0, unit: UNIT_AUTO };
    }
    const s = val.trim().toLowerCase();
    if (!s || s.includes('(')) return null;
    if (s === 'auto') return { value: 0, unit: UNIT_AUTO };
    const slen = s.length;
    if (s.endsWith('%')) {
      const n = parseFiniteSlice(s, slen - 1);
      return n !== null ? { value: n, unit: UNIT_PERCENT } : null;
    }
    if (s.endsWith('px')) {
      const n = parseFiniteSlice(s, slen - 2);
      return n !== null ? { value: n, unit: UNIT_POINT } : null;
    }
    if (s.endsWith('dvw') || s.endsWith('svw') || s.endsWith('lvw')) {
      const n = parseFiniteSlice(s, slen - 3);
      return n !== null ? { value: n, unit: UNIT_VW } : null;
    }
    if (s.endsWith('dvh') || s.endsWith('svh') || s.endsWith('lvh')) {
      const n = parseFiniteSlice(s, slen - 3);
      return n !== null ? { value: n, unit: UNIT_VH } : null;
    }
    if (s.endsWith('vw')) {
      const n = parseFiniteSlice(s, slen - 2);
      return n !== null ? { value: n, unit: UNIT_VW } : null;
    }
    if (s.endsWith('vh')) {
      const n = parseFiniteSlice(s, slen - 2);
      return n !== null ? { value: n, unit: UNIT_VH } : null;
    }
    if (s.endsWith('rem')) {
      const n = parseFiniteSlice(s, slen - 3);
      return n !== null ? { value: n, unit: UNIT_REM } : null;
    }
    if (s.endsWith('em')) {
      const n = parseFiniteSlice(s, slen - 2);
      return n !== null ? { value: n, unit: UNIT_EM } : null;
    }
    const n = Number(s);
    if (Number.isFinite(n)) return { value: n, unit: UNIT_POINT };
  }
  return null;
}

export function parseAngle(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? { value: val, unit: UNIT_DEG } : null;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (!s) return null;
    const slen = s.length;
    // Check `grad` BEFORE `rad` because `'grad'.endsWith('rad')` is true.
    if (s.endsWith('grad')) {
      const n = parseFiniteSlice(s, slen - 4);
      return n !== null ? { value: n * 0.9, unit: UNIT_DEG } : null;
    }
    if (s.endsWith('rad')) {
      const n = parseFiniteSlice(s, slen - 3);
      return n !== null ? { value: n, unit: UNIT_RAD } : null;
    }
    if (s.endsWith('deg')) {
      const n = parseFiniteSlice(s, slen - 3);
      return n !== null ? { value: n, unit: UNIT_DEG } : null;
    }
    if (s.endsWith('turn')) {
      const n = parseFiniteSlice(s, slen - 4);
      return n !== null ? { value: n * 360, unit: UNIT_DEG } : null;
    }
    const n = Number(s);
    if (Number.isFinite(n)) return { value: n, unit: UNIT_DEG };
  }
  return null;
}

export function parseBoxShorthand(val) {
  const single = parseDim(val);
  if (single) return [single, single, single, single];
  if (typeof val !== 'string' || val.includes('(')) return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/\s+/);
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

const BARE_NUM_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

export function parseFlexShorthand(val, map) {
  if (typeof val !== 'string' || val.includes('(')) return false;
  const trimmed = val.trim().toLowerCase();
  if (!trimmed) return false;
  if (trimmed === 'none') {
    if (map) {
      map.set(STYLE_KEY.flexGrow, { value: 0, unit: UNIT_POINT });
      map.set(STYLE_KEY.flexShrink, { value: 0, unit: UNIT_POINT });
      map.set(STYLE_KEY.flexBasis, { value: 0, unit: UNIT_AUTO });
    }
    return true;
  }
  if (trimmed === 'auto') {
    if (map) {
      map.set(STYLE_KEY.flexGrow, { value: 1, unit: UNIT_POINT });
      map.set(STYLE_KEY.flexShrink, { value: 1, unit: UNIT_POINT });
      map.set(STYLE_KEY.flexBasis, { value: 0, unit: UNIT_AUTO });
    }
    return true;
  }
  if (trimmed === 'initial') {
    if (map) {
      map.set(STYLE_KEY.flexGrow, { value: 0, unit: UNIT_POINT });
      map.set(STYLE_KEY.flexShrink, { value: 1, unit: UNIT_POINT });
      map.set(STYLE_KEY.flexBasis, { value: 0, unit: UNIT_AUTO });
    }
    return true;
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) {
    if (BARE_NUM_RE.test(parts[0])) {
      if (map) map.set(STYLE_KEY.flex, { value: Number(parts[0]), unit: UNIT_POINT });
      return true;
    }
    const basis = parseDim(parts[0]);
    if (!basis) return false;
    if (map) {
      map.set(STYLE_KEY.flexGrow, { value: 1, unit: UNIT_POINT });
      map.set(STYLE_KEY.flexShrink, { value: 1, unit: UNIT_POINT });
      map.set(STYLE_KEY.flexBasis, basis);
    }
    return true;
  }
  if (parts.length === 2 && BARE_NUM_RE.test(parts[0])) {
    const grow = Number(parts[0]);
    if (BARE_NUM_RE.test(parts[1])) {
      if (map) {
        map.set(STYLE_KEY.flexGrow, { value: grow, unit: UNIT_POINT });
        map.set(STYLE_KEY.flexShrink, { value: Number(parts[1]), unit: UNIT_POINT });
        map.set(STYLE_KEY.flexBasis, { value: 0, unit: UNIT_POINT });
      }
      return true;
    }
    const basis = parseDim(parts[1]);
    if (!basis) return false;
    if (map) {
      map.set(STYLE_KEY.flexGrow, { value: grow, unit: UNIT_POINT });
      map.set(STYLE_KEY.flexShrink, { value: 1, unit: UNIT_POINT });
      map.set(STYLE_KEY.flexBasis, basis);
    }
    return true;
  }
  if (parts.length === 3 && BARE_NUM_RE.test(parts[0]) && BARE_NUM_RE.test(parts[1])) {
    const basis = parseDim(parts[2]);
    if (!basis) return false;
    if (map) {
      map.set(STYLE_KEY.flexGrow, { value: Number(parts[0]), unit: UNIT_POINT });
      map.set(STYLE_KEY.flexShrink, { value: Number(parts[1]), unit: UNIT_POINT });
      map.set(STYLE_KEY.flexBasis, basis);
    }
    return true;
  }
  return false;
}

export function parseTextDecoration(val) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed === 'none') return 0;
  const parts = trimmed.split(/\s+/);
  let mask = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p === 'underline') mask |= 1;
    else if (p === 'line-through') mask |= 2;
    else if (p === 'overline') mask |= 4;
    else return null;
  }
  return mask;
}

const FONT_WEIGHT_NUM_RE = /^\d+(?:\.\d+)?$/;

export function parseFontWeight(val) {
  if (typeof val === 'number') {
    return Number.isFinite(val) && val >= 1 && val <= 1000 ? val : null;
  }
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    const mapped = FONT_WEIGHT_MAP[s];
    if (mapped !== undefined) return mapped;
    if (FONT_WEIGHT_NUM_RE.test(s)) {
      const n = Number(s);
      if (Number.isFinite(n) && n >= 1 && n <= 1000) return n;
    }
  }
  return null;
}

export function isValidShadowOffset(val) {
  if (val == null || typeof val !== 'object' || Array.isArray(val)) return false;
  return Number.isFinite(val.width) && Number.isFinite(val.height);
}

export const TRANSFORM_DEPS = {
  styleKey: STYLE_KEY,
  parseDim,
  parseAngle,
  unitPoint: UNIT_POINT,
  unitDeg: UNIT_DEG,
};

export function isIdentityTransform(val) {
  if (typeof val === 'string') {
    const t = val.trim().toLowerCase();
    return t === '' || t === 'none';
  }
  if (Array.isArray(val)) return val.length === 0;
  if (val && typeof val === 'object' && val._pure === 0 && Array.isArray(val.$$bakeTransform)) {
    return val.$$bakeTransform.length === 0;
  }
  return false;
}

export function isEncodableTransformValue(val) {
  if (isIdentityTransform(val)) return true;
  if (typeof val === 'string' && CSS_FN_RE.test(val)) return true;
  if (encodeTransformFallbackCss(val, TRANSFORM_DEPS) !== '') return true;
  const probe = new Map();
  encodeTransformEntries(val, probe, TRANSFORM_DEPS);
  return probe.size > 0;
}

export function isDirectFastKey(k) {
  if (INLINE_SHORTHAND_KEYS.has(k)) return true;
  const id = STYLE_KEY[k];
  return id !== undefined && DIRECT_KEY_KIND[id] !== DIRECT_KIND_NONE;
}

export function isDirectDimKey(k) {
  const id = STYLE_KEY[k];
  return id !== undefined && DIRECT_KEY_KIND[id] === DIRECT_KIND_DIM;
}

export function isDirectColorKey(k) {
  const id = STYLE_KEY[k];
  return id !== undefined && DIRECT_KEY_KIND[id] === DIRECT_KIND_COLOR;
}

/** True when `encodePropsStyles` directly encodes `(k, v)` into `STYLE_KEY` without needing `extra-css`. */
export function canDirectEncode(k, v) {
  const id = STYLE_KEY[k];
  if (id !== undefined) {
    const kind = DIRECT_KEY_KIND[id];
    if (kind === DIRECT_KIND_DIM) return parseDim(v) !== null;
    if (kind === DIRECT_KIND_ENUM) {
      if (typeof v !== 'string') return false;
      const tbl = ENUM_BY_ID[id];
      return (tbl[v] ?? tbl[v.toLowerCase()]) !== undefined;
    }
    if (kind === DIRECT_KIND_COLOR) return encodeColorEntry(v, UNIT_POINT, UNIT_AUTO) !== null;
  }
  if (k === 'padding' || k === 'margin' || k === 'inset') return parseBoxShorthand(v) !== null;
  if (k === 'paddingHorizontal' || k === 'paddingVertical' || k === 'marginHorizontal' || k === 'marginVertical') {
    return parseDim(v) !== null;
  }
  if (k === 'flex')
    return (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && parseFlexShorthand(v, null));
  if (k === 'fontWeight') return parseFontWeight(v) !== null;
  if (k === 'lineHeight') return encodeLineHeightEntry(v, LINE_HEIGHT_UNITS) !== null;
  if (k === 'textDecoration' || k === 'textDecorationLine') return parseTextDecoration(v) !== null;
  return false;
}

/**
 * True when `encodeExtraInlineCss` routes `(k, v)` through the inline CSS text path (`bn.attr(h, 'style', ...)`).
 * Value validity on the CSS text path is decided by `bake-css` itself (`bake-css-lint` statically and during
 * first-screen bake; `__bn.lintInlineStyle` dynamically in dev) — there is no second CSS value list in JS.
 * `k` is already normalized via `styleKey(rawKey)`.
 */
export function isExtraCssHandled(k, v) {
  if (v === undefined || v === null) return true;
  if (k.startsWith('--')) {
    return validateInlineCssVarValue(k, v) === null;
  }
  if (isLogicalStyleKey(k)) {
    return formatDelegatedCssValue(k, v) !== null;
  }
  if (k === 'background') {
    return typeof v === 'string' && v.trim().length > 0;
  }
  if (k === 'transform') {
    return (typeof v === 'string' && CSS_FN_RE.test(v)) || encodeTransformFallbackCss(v, TRANSFORM_DEPS) !== '';
  }
  if (RN_ONLY_NON_CSS_KEYS.has(k)) return false;
  if (isDirectFastKey(k)) {
    return typeof v === 'string' && v.trim().length > 0;
  }
  if (isExtraCssTargetProp(k)) {
    if (typeof v === 'string') return v.trim().length > 0;
    return typeof v === 'number' && Number.isFinite(v);
  }
  return false;
}

/** Whether runtime Signal style encoding throws on unencodable declarations (dev builds & tests). */
export function isInlineStyleChecked() {
  return typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;
}

export function formatValueForDiagnostic(v) {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number') return String(v);
  if (v === null) return 'null';
  if (typeof v === 'object') {
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  }
  return String(v);
}

/**
 * Check whether an inline style key `rawKey` (with an unknown/dynamic runtime value) can be
 * encoded by the native Signal style encoder. Returns `null` when encodable, or a structured
 * diagnostic when unsupported or unencodable.
 */
export function validateInlineStyleKey(rawKey) {
  if (typeof rawKey !== 'string' || !rawKey) {
    return {
      id: 'inline-style-property',
      key: String(rawKey),
      cssProp: String(rawKey),
      message: `Unsupported inline style property \`${String(rawKey)}\` on native targets.`,
    };
  }
  const k = styleKey(rawKey);
  if (
    k.startsWith('--') ||
    isLogicalStyleKey(k) ||
    INLINE_SHORTHAND_KEYS.has(k) ||
    isExtraCssTargetProp(k) ||
    (k in STYLE_KEY && !UNENCODABLE_SCHEMA_KEYS.has(k))
  ) {
    return null;
  }
  const cssProp = toCssPropName(k);
  if (cssProp === 'container-type' || cssProp === 'container-name' || cssProp === 'container') {
    return {
      id: 'inline-style-property',
      key: rawKey,
      cssProp,
      message: `Unsupported inline style property \`${rawKey}\` on native targets: CSS container queries (\`@container\` / \`${cssProp}\`) fail closed on native targets. Instead: use \`@media\` for viewport breakpoints, or \`onLayout\` for the size of one element (inline-style-property).`,
    };
  }
  return {
    id: 'inline-style-property',
    key: rawKey,
    cssProp,
    message: `Unsupported inline style property \`${rawKey}\` on native targets: native styling does not support \`${cssProp}\` and would drop it. Instead: use a supported style property (inline-style-property).`,
  };
}

// An escaped character, a string, a comment or an unquoted URL: what it holds ends nothing.
const CLOSED_TEXT = /\\[^\n]|"(?:[^"\\\n]|\\[^])*"|'(?:[^'\\\n]|\\[^])*'|\/\*[^]*?\*\/|url\([^"')]*\)/gi;

/**
 * Text that would change the declaration behind it: `red; width: 9px` writes a second one, and an open
 * comment, quote or bracket takes in the next one. CSSOM refuses or closes such a value.
 */
function leavesDeclaration(value) {
  if (!/[;{}"'\\()[\]]|\/\*/.test(value)) return false;
  const rest = value.replace(CLOSED_TEXT, ' ');
  if (/[;{}"'\\]|\/\*/.test(rest)) return true;
  // The closing brackets still owed, the next one last.
  let open = '';
  for (const c of rest) {
    if (c === '(') open += ')';
    else if (c === '[') open += ']';
    else if (c === ')' || c === ']') {
      if (!open.endsWith(c)) return true;
      open = open.slice(0, -1);
    }
  }
  return open !== '';
}

/** What is wrong with the text of a style value, whatever the property, or null. */
function textError(value) {
  if (typeof value !== 'string') return null;
  if (leavesDeclaration(value)) return 'a quote, comment or bracket stays open, or the value ends early';
  // CSSOM refuses it in a value, and HTML from a server applies it. So the two would differ.
  if (value.includes('!') && /!\s*important\b/i.test(value.replace(CLOSED_TEXT, ' ')))
    return '`!important` is not part of a style value. Put the declaration into a class';
  return null;
}

/** What the shadow keys of React Native take: they have no CSS text that the engine could check. */
function isShadowValue(k, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return false;
  return k !== 'shadowOpacity' || value <= 1;
}

/**
 * Validate a single inline style declaration `(rawKey, value)` against the exact same tables and
 * parsers used by `encodePropsStyles` + `encodeExtraInlineCss`.
 * Returns `null` when encodable, or a structured diagnostic `{ id, key, cssProp, message }`.
 */
export function validateInlineStyleEntry(rawKey, value) {
  if (value === undefined || value === null) return null;
  if (typeof rawKey !== 'string' || !rawKey) return validateInlineStyleKey(rawKey);
  const k = styleKey(rawKey);
  const wrong = textError(value);

  if (k.startsWith('--')) {
    const reason = wrong ?? validateInlineCssVarValue(k, value);
    if (reason === null) return null;
    return {
      id: 'inline-style-value',
      key: rawKey,
      cssProp: k,
      message: `Invalid inline CSS custom property \`${rawKey}: ${formatValueForDiagnostic(value)}\`: ${reason} (inline-style-value).`,
    };
  }

  if (wrong !== null) {
    return {
      id: 'inline-style-value',
      key: rawKey,
      cssProp: toCssPropName(k),
      message: `Invalid inline style \`${rawKey}: ${formatValueForDiagnostic(value)}\`: ${wrong} (inline-style-value).`,
    };
  }
  if (isLogicalStyleKey(k)) {
    if (formatDelegatedCssValue(k, value) !== null) return null;
    const cssProp = toCssPropName(k);
    return {
      id: 'inline-style-value',
      key: rawKey,
      cssProp,
      message: `Unencodable inline style \`${rawKey}: ${formatValueForDiagnostic(value)}\` on native targets: logical property expects a CSS value string or finite number (inline-style-value).`,
    };
  } else if (k === 'padding' || k === 'margin' || k === 'inset') {
    if (parseBoxShorthand(value) !== null || isExtraCssHandled(k, value)) return null;
  } else if (
    k === 'paddingHorizontal' ||
    k === 'paddingVertical' ||
    k === 'marginHorizontal' ||
    k === 'marginVertical'
  ) {
    if (parseDim(value) !== null || isExtraCssHandled(k, value)) return null;
  } else if (k === 'flex') {
    if (
      (typeof value === 'number' && Number.isFinite(value)) ||
      (typeof value === 'string' && parseFlexShorthand(value, null)) ||
      isExtraCssHandled(k, value)
    ) {
      return null;
    }
  } else if (k === 'shadowOffset') {
    if (isValidShadowOffset(value)) return null;
  } else if (k === 'shadowRadius' || k === 'shadowOpacity' || k === 'elevation') {
    if (isShadowValue(k, value)) return null;
  } else if (k === 'transform') {
    if (isEncodableTransformValue(value)) return null;
  } else if (k === 'resizeMode') {
    if (
      typeof value === 'string' &&
      (ENUM_TABLES.objectFit[value] ?? ENUM_TABLES.objectFit[value.toLowerCase()]) !== undefined
    ) {
      return null;
    }
  } else if (k === 'textDecorationLine' || k === 'textDecoration') {
    if (parseTextDecoration(value) !== null || isExtraCssHandled(k, value)) return null;
  } else if (k === 'background') {
    if (
      (typeof value === 'number' && Number.isFinite(value)) ||
      encodeColorEntry(value, UNIT_POINT, UNIT_AUTO) !== null ||
      isExtraCssHandled(k, value)
    ) {
      return null;
    }
  } else if (k === 'fontWeight') {
    if (parseFontWeight(value) !== null || isExtraCssHandled(k, value)) return null;
  } else if (k === 'lineHeight') {
    if (encodeLineHeightEntry(value, LINE_HEIGHT_UNITS) !== null || isExtraCssHandled(k, value)) return null;
  } else if (k in STYLE_KEY && !NON_DIRECT_SCHEMA_KEYS.has(k)) {
    if (COLOR_KEYS.has(k)) {
      if (encodeColorEntry(value, UNIT_POINT, UNIT_AUTO) !== null || isExtraCssHandled(k, value)) return null;
    } else {
      const tbl = ENUM_TABLES[k];
      if (tbl !== undefined) {
        if (
          (typeof value === 'string' && (tbl[value] ?? tbl[value.toLowerCase()]) !== undefined) ||
          isExtraCssHandled(k, value)
        ) {
          return null;
        }
      } else if (parseDim(value) !== null || isExtraCssHandled(k, value)) {
        return null;
      }
    }
  } else if (isExtraCssHandled(k, value)) {
    return null;
  } else {
    const keyErr = validateInlineStyleKey(rawKey);
    if (keyErr) {
      const cssProp = toCssPropName(k);
      if (cssProp === 'container-type' || cssProp === 'container-name' || cssProp === 'container') {
        return keyErr;
      }
      if (keyErr.id === 'inline-style-unencodable') {
        return {
          id: 'inline-style-unencodable',
          key: rawKey,
          cssProp,
          message: `Unencodable inline style \`${rawKey}: ${formatValueForDiagnostic(value)}\` on native targets: \`${cssProp}\` is not encodable inline and would be dropped at runtime. Instead: move it to a CSS stylesheet class (inline-style-unencodable).`,
        };
      }
      return {
        id: 'inline-style-property',
        key: rawKey,
        cssProp,
        message: `Unsupported inline style \`${rawKey}: ${formatValueForDiagnostic(value)}\` on native targets: native styling does not support \`${cssProp}\` and would drop it. Instead: use a supported style property (inline-style-property).`,
      };
    }
  }

  const cssProp = toCssPropName(k);
  return {
    id: 'inline-style-value',
    key: rawKey,
    cssProp,
    message: `Unencodable inline style \`${rawKey}: ${formatValueForDiagnostic(value)}\` on native targets: value cannot be encoded and would be dropped at runtime. Instead: pass a supported value for \`${rawKey}\` (inline-style-value).`,
  };
}
