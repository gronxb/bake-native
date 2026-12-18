import { getStyleOverlay } from '../direct-style.js';
import {
  TAG_NAMES,
  STYLE_KEY_NAMES,
  UNIT_AUTO,
  UNIT_DEG,
  UNIT_EM,
  UNIT_PERCENT,
  UNIT_POINT,
  UNIT_RAD,
  UNIT_REM,
  UNIT_VH,
  UNIT_VW,
} from './schema.js';
export * from './schema.js';

export const TAG_ID = Object.create(null);
for (let i = 0; i < TAG_NAMES.length; i++) {
  TAG_ID[TAG_NAMES[i]] = i;
}
// Legacy/internal aliases mapped onto direct tags
TAG_ID['bake-container'] = TAG_ID.View;
TAG_ID['bake-text'] = TAG_ID.Text;
TAG_ID['bake-image'] = TAG_ID.Image;
TAG_ID['bake-header'] = TAG_ID.NativeHeader;
TAG_ID['bake-tabbar'] = TAG_ID.NativeTabBar;
TAG_ID['bake-list'] = TAG_ID.List;
TAG_ID['bake-chart'] = TAG_ID.Chart;
TAG_ID['bake-scroll'] = TAG_ID.ScrollView;
TAG_ID['bake-spinner'] = TAG_ID.ActivityIndicator;
TAG_ID['bake-custom'] = TAG_ID.Custom;
TAG_ID['bake-switch'] = TAG_ID.Switch;
TAG_ID['bake-modal'] = TAG_ID.Modal;
TAG_ID['bake-textinput'] = TAG_ID.TextInput;

export const TEXT_TAG_SET = new Set([
  'Text',
  'bake-text',
  'span',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'label',
  'a',
  'strong',
  'b',
  'em',
  'code',
  'kbd',
  'pre',
  'small',
]);

export function resolveTag(type) {
  const id = TAG_ID[type];
  if (id === undefined) {
    throw new Error(`BakeNative fail-closed: unsupported element tag "${String(type)}"`);
  }
  return id;
}

export const STYLE_KEY = Object.create(null);
for (let i = 0; i < STYLE_KEY_NAMES.length; i++) {
  STYLE_KEY[STYLE_KEY_NAMES[i]] = i;
}

const NAMED_COLORS = {
  transparent: 0x00000000,
  black: 0xff000000,
  white: 0xffffffff,
  red: 0xffff0000,
  green: 0xff008000,
  blue: 0xff0000ff,
  yellow: 0xffffff00,
  cyan: 0xff00ffff,
  magenta: 0xffff00ff,
  gray: 0xff808080,
  grey: 0xff808080,
  silver: 0xffc0c0c0,
  orange: 0xffffa500,
  purple: 0xff800080,
  pink: 0xffffc0cb,
  indigo: 0xff4b0082,
  teal: 0xff008080,
  navy: 0xff000080,
};

function hexDigit(c) {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 97 && c <= 102) return c - 87;
  if (c >= 65 && c <= 70) return c - 55;
  return -1;
}

const colorCache = new Map();

export function tryParseColor(input) {
  if (typeof input === 'number') return Number.isFinite(input) ? input >>> 0 : null;
  if (typeof input !== 'string') return null;
  const cached = colorCache.get(input);
  if (cached !== undefined) return cached;
  // Fast zero-alloc path for #rrggbb (the most common color literal)
  if (input.length === 7 && input.charCodeAt(0) === 35) {
    const h1 = hexDigit(input.charCodeAt(1));
    const h2 = hexDigit(input.charCodeAt(2));
    const h3 = hexDigit(input.charCodeAt(3));
    const h4 = hexDigit(input.charCodeAt(4));
    const h5 = hexDigit(input.charCodeAt(5));
    const h6 = hexDigit(input.charCodeAt(6));
    if ((h1 | h2 | h3 | h4 | h5 | h6) >= 0) {
      const argb = ((0xff << 24) | (h1 << 20) | (h2 << 16) | (h3 << 12) | (h4 << 8) | (h5 << 4) | h6) >>> 0;
      if (colorCache.size < 512) colorCache.set(input, argb);
      return argb;
    }
  }
  const s = input.trim().toLowerCase();
  if (!s) return null;
  if (s in NAMED_COLORS) {
    const argb = NAMED_COLORS[s];
    if (colorCache.size < 512) colorCache.set(input, argb);
    return argb;
  }
  if (s[0] === '#') {
    const hex = s.slice(1);
    if (hex.length === 3 && /^[0-9a-f]{3}$/.test(hex)) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      return ((0xff << 24) | (r << 16) | (g << 8) | b) >>> 0;
    }
    if (hex.length === 4 && /^[0-9a-f]{4}$/.test(hex)) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = parseInt(hex[3] + hex[3], 16);
      return ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
    }
    if (hex.length === 6 && /^[0-9a-f]{6}$/.test(hex)) {
      return ((0xff << 24) | parseInt(hex, 16)) >>> 0;
    }
    if (hex.length === 8 && /^[0-9a-f]{8}$/.test(hex)) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = parseInt(hex.slice(6, 8), 16);
      return ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
    }
    return null;
  }
  const m = /^rgba?\(\s*([\d.]+%?)\s*[,\s]\s*([\d.]+%?)\s*[,\s]\s*([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const ch = (raw) => {
      const v = raw.endsWith('%') ? (parseFloat(raw) / 100) * 255 : Number(raw);
      return Math.max(0, Math.min(255, Math.round(v)));
    };
    const r = ch(m[1]);
    const g = ch(m[2]);
    const b = ch(m[3]);
    let a = 255;
    if (m[4] !== undefined) {
      a = m[4].endsWith('%') ? Math.round((parseFloat(m[4]) / 100) * 255) : Math.round(parseFloat(m[4]) * 255);
      a = Math.max(0, Math.min(255, a));
    }
    return ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
  }
  const hm =
    /^hsla?\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:deg|rad|grad|turn)?)\s*[,\s]\s*([+-]?(?:\d+\.?\d*|\.\d+)%?)\s*[,\s]\s*([+-]?(?:\d+\.?\d*|\.\d+)%?)(?:\s*[,/]\s*([+-]?(?:\d+\.?\d*|\.\d+)%?))?\s*\)$/.exec(
      s,
    );
  if (hm) {
    const hRaw = hm[1];
    let h = parseFloat(hRaw);
    if (hRaw.endsWith('turn')) h *= 360;
    else if (hRaw.endsWith('rad')) h *= 180 / Math.PI;
    else if (hRaw.endsWith('grad')) h *= 0.9;
    h = ((h % 360) + 360) % 360;
    const sat = Math.max(0, Math.min(1, parseFloat(hm[2]) / 100));
    const lig = Math.max(0, Math.min(1, parseFloat(hm[3]) / 100));
    const c = (1 - Math.abs(2 * lig - 1)) * sat;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m0 = lig - c / 2;
    let r1 = 0,
      g1 = 0,
      b1 = 0;
    if (h < 60) {
      r1 = c;
      g1 = x;
    } else if (h < 120) {
      r1 = x;
      g1 = c;
    } else if (h < 180) {
      g1 = c;
      b1 = x;
    } else if (h < 240) {
      g1 = x;
      b1 = c;
    } else if (h < 300) {
      r1 = x;
      b1 = c;
    } else {
      r1 = c;
      b1 = x;
    }
    const r = Math.max(0, Math.min(255, Math.round((r1 + m0) * 255)));
    const g = Math.max(0, Math.min(255, Math.round((g1 + m0) * 255)));
    const b = Math.max(0, Math.min(255, Math.round((b1 + m0) * 255)));
    let a = 255;
    if (hm[4] !== undefined) {
      a = hm[4].endsWith('%') ? Math.round((parseFloat(hm[4]) / 100) * 255) : Math.round(parseFloat(hm[4]) * 255);
      a = Math.max(0, Math.min(255, a));
    }
    return ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
  }
  return null;
}

export function parseColor(input) {
  const c = tryParseColor(input);
  return c === null ? 0 : c;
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
  if (typeof val === 'number') return { value: val, unit: UNIT_DEG };
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (s.endsWith('rad')) return { value: parseFloat(s), unit: UNIT_RAD };
    if (s.endsWith('deg')) return { value: parseFloat(s), unit: UNIT_DEG };
    if (s.endsWith('turn')) return { value: parseFloat(s) * 360, unit: UNIT_DEG };
    const n = parseFloat(s);
    if (!Number.isNaN(n)) return { value: n, unit: UNIT_DEG };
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

const COLOR_KEYS = new Set([
  'backgroundColor',
  'borderColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'outlineColor',
  'shadowColor',
  'color',
  'lineColor',
]);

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
      if (v !== undefined) out[k] = v;
    }
  }
  return out;
}

function encodeTransform(transform, map) {
  if (Array.isArray(transform)) {
    // React Native transform array: [{ translateX: 10 }, { translateY: 4 }, { scale: 1.2 }, { rotate: '45deg' }]
    for (let i = 0; i < transform.length; i++) {
      const item = transform[i];
      if (!item || typeof item !== 'object') continue;
      if (item.translateX !== undefined) {
        const d = parseDim(item.translateX);
        if (d) map.set(STYLE_KEY.translateX, d);
      }
      if (item.translateY !== undefined) {
        const d = parseDim(item.translateY);
        if (d) map.set(STYLE_KEY.translateY, d);
      }
      if (item.scale !== undefined) {
        map.set(STYLE_KEY.scaleX, { value: Number(item.scale), unit: UNIT_POINT });
        map.set(STYLE_KEY.scaleY, { value: Number(item.scale), unit: UNIT_POINT });
      }
      if (item.scaleX !== undefined) {
        map.set(STYLE_KEY.scaleX, { value: Number(item.scaleX), unit: UNIT_POINT });
      }
      if (item.scaleY !== undefined) {
        map.set(STYLE_KEY.scaleY, { value: Number(item.scaleY), unit: UNIT_POINT });
      }
      if (item.rotate !== undefined) {
        const a = parseAngle(item.rotate);
        if (a) map.set(STYLE_KEY.rotate, a);
      }
      if (item.skewX !== undefined) {
        const a = parseAngle(item.skewX);
        if (a) map.set(STYLE_KEY.skewX, a);
      }
      if (item.skewY !== undefined) {
        const a = parseAngle(item.skewY);
        if (a) map.set(STYLE_KEY.skewY, a);
      }
    }
    return;
  }
  if (typeof transform === 'string') {
    // CSS transform string: "translate(10px, 20px) translateX(5px) scale(1.5) rotate(45deg)"
    const re = /([a-zA-Z]+)\(([^)]*)\)/g;
    let m;
    while ((m = re.exec(transform)) !== null) {
      const fn = m[1].toLowerCase();
      const args = m[2].split(',').map((s) => s.trim());
      if (fn === 'translate' || fn === 'translate3d') {
        const dx = parseDim(args[0]);
        const dy = args[1] !== undefined ? parseDim(args[1]) : { value: 0, unit: UNIT_POINT };
        if (dx) map.set(STYLE_KEY.translateX, dx);
        if (dy) map.set(STYLE_KEY.translateY, dy);
      } else if (fn === 'translatex') {
        const dx = parseDim(args[0]);
        if (dx) map.set(STYLE_KEY.translateX, dx);
      } else if (fn === 'translatey') {
        const dy = parseDim(args[0]);
        if (dy) map.set(STYLE_KEY.translateY, dy);
      } else if (fn === 'scale') {
        const sx = Number(args[0]);
        const sy = args[1] !== undefined ? Number(args[1]) : sx;
        if (!Number.isNaN(sx)) map.set(STYLE_KEY.scaleX, { value: sx, unit: UNIT_POINT });
        if (!Number.isNaN(sy)) map.set(STYLE_KEY.scaleY, { value: sy, unit: UNIT_POINT });
      } else if (fn === 'scalex') {
        const sx = Number(args[0]);
        if (!Number.isNaN(sx)) map.set(STYLE_KEY.scaleX, { value: sx, unit: UNIT_POINT });
      } else if (fn === 'scaley') {
        const sy = Number(args[0]);
        if (!Number.isNaN(sy)) map.set(STYLE_KEY.scaleY, { value: sy, unit: UNIT_POINT });
      } else if (fn === 'rotate' || fn === 'rotatez') {
        const a = parseAngle(args[0]);
        if (a) map.set(STYLE_KEY.rotate, a);
      } else if (fn === 'skewx') {
        const a = parseAngle(args[0]);
        if (a) map.set(STYLE_KEY.skewX, a);
      } else if (fn === 'skewy') {
        const a = parseAngle(args[0]);
        if (a) map.set(STYLE_KEY.skewY, a);
      }
    }
  }
}

const CSS_FN_RE =
  /(?:^|[\s,/(+\-*])(?:env|var|calc|max|min|clamp|anchor|anchor-size|color-mix|light-dark|fit-content|minmax|repeat|linear-gradient|radial-gradient|conic-gradient|repeating-linear-gradient|repeating-radial-gradient|url)\s*\(|!\s*important\s*$/i;

const EXTRA_CSS_KEYS = new Set([
  'accentColor',
  'backgroundImage',
  'backgroundSize',
  'backgroundPosition',
  'backgroundRepeat',
  'fontFamily',
  'fontSynthesis',
  'fontVariantNumeric',
  'objectPosition',
  'touchAction',
  'transition',
  'transitionProperty',
  'transitionDuration',
  'transitionTimingFunction',
  'transitionDelay',
  'animation',
  'animationName',
  'animationDuration',
  'animationTimingFunction',
  'animationDelay',
  'animationIterationCount',
  'animationDirection',
  'animationFillMode',
  'animationPlayState',
  'anchorName',
  'positionAnchor',
  'positionTryFallbacks',
  'positionArea',
]);

export function parseCssInlineString(cssText) {
  const out = {};
  if (typeof cssText !== 'string') return out;
  const decls = cssText.split(';');
  for (let i = 0; i < decls.length; i++) {
    const d = decls[i].trim();
    if (!d) continue;
    const colon = d.indexOf(':');
    if (colon <= 0) continue;
    const rawKey = d.slice(0, colon).trim();
    const val = d.slice(colon + 1).trim();
    if (!rawKey || !val) continue;
    out[rawKey.startsWith('--') ? rawKey : styleKey(rawKey.toLowerCase())] = val;
  }
  return out;
}

function styleKey(key) {
  if (!key.includes('-') || key.startsWith('--')) return key;
  return key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function toCssPropName(k) {
  if (k.startsWith('--')) return k;
  return k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
}

/**
 * Extract inline CSS declarations that cannot be represented as a single numeric `(value, unit)`
 * style entry (e.g. `env(...)`, `var(...)`, `calc(...)`, `max(...)`, `min(...)`, `clamp(...)`,
 * `anchor(...)`, CSS custom properties `--*`, gradients, transitions, animations).
 * Returns a semicolon-terminated CSS declaration string suitable for `bn.attr(h, 'style', cssText)`,
 * or `''` when all properties are handled by direct numeric styles.
 */
const frozenExtraCssCache = new WeakMap();
const frozenStyleMapCache = new WeakMap();

function getFrozenStyleMap(style) {
  let cached = frozenStyleMapCache.get(style);
  if (!cached) {
    cached = new Map();
    encodePlainStyleObject(style, cached);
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
  if (k === 'resizeMode') {
    const code = ENUM_TABLES.objectFit[String(v).toLowerCase()];
    return code !== undefined ? { keyId: STYLE_KEY.objectFit, value: code, unit: UNIT_POINT } : null;
  }
  const keyId = STYLE_KEY[k];
  if (keyId === undefined) return null;
  if (COLOR_KEYS.has(k)) {
    const c = tryParseColor(v);
    return c !== null ? { keyId, value: c, unit: UNIT_POINT } : null;
  }
  if (k in ENUM_TABLES) {
    const code = typeof v === 'number' ? v : ENUM_TABLES[k][String(v).toLowerCase()];
    return code !== undefined ? { keyId, value: code, unit: UNIT_POINT } : null;
  }
  const d = parseDim(v);
  return d ? { keyId, value: d.value, unit: d.unit } : null;
}

function hasExtraInlineCssProp(k, v) {
  if (v === undefined || v === null || v === '') return false;
  if (k === 'background') return typeof v === 'string';
  if (k.startsWith('--') || EXTRA_CSS_KEYS.has(k)) return true;
  return typeof v === 'string' && CSS_FN_RE.test(v);
}

export function encodeExtraInlineCss(style) {
  if (!style) return '';
  if (typeof style === 'object' && !Array.isArray(style)) {
    const cached = frozenExtraCssCache.get(style);
    if (cached !== undefined) return cached;
    const overlay = getStyleOverlay(style);
    if (overlay) {
      const baseExtra = encodeExtraInlineCss(overlay.base);
      if (!baseExtra && !hasExtraInlineCssProp(styleKey(overlay.key), overlay.val)) {
        if (Object.isFrozen(style)) frozenExtraCssCache.set(style, '');
        return '';
      }
    }
  }
  const isFrozenObj = typeof style === 'object' && !Array.isArray(style) && Object.isFrozen(style);
  let flat;
  if (typeof style === 'string') {
    flat = parseCssInlineString(style);
  } else if (Array.isArray(style)) {
    flat = flattenStyle(style, {});
  } else if (typeof style === 'object') {
    flat = style;
  } else {
    return '';
  }

  let extraCss = '';
  const keys = Object.keys(flat);
  for (let i = 0; i < keys.length; i++) {
    const k = styleKey(keys[i]);
    const v = flat[keys[i]];
    if (v === undefined || v === null || v === '') continue;
    if (k === 'background') {
      if (typeof v === 'string') {
        const lower = v.trim().toLowerCase();
        if (
          !lower.includes('gradient') &&
          !lower.includes('url(') &&
          !CSS_FN_RE.test(lower) &&
          tryParseColor(v) !== null
        ) {
          continue; // Solid color already encoded into STYLE_KEY.backgroundColor
        }
        extraCss += `background:${v};`;
      }
      continue;
    }
    if (k.startsWith('--') || EXTRA_CSS_KEYS.has(k)) {
      extraCss += `${toCssPropName(k)}:${v};`;
      continue;
    }
    if (typeof v === 'string' && CSS_FN_RE.test(v)) {
      if (k === 'paddingHorizontal') {
        extraCss += `padding-left:${v};padding-right:${v};`;
      } else if (k === 'paddingVertical') {
        extraCss += `padding-top:${v};padding-bottom:${v};`;
      } else if (k === 'marginHorizontal') {
        extraCss += `margin-left:${v};margin-right:${v};`;
      } else if (k === 'marginVertical') {
        extraCss += `margin-top:${v};margin-bottom:${v};`;
      } else {
        extraCss += `${toCssPropName(k)}:${v};`;
      }
    }
  }
  if (isFrozenObj) frozenExtraCssCache.set(style, extraCss);
  return extraCss;
}

function encodeOneStyleObject(obj, map) {
  if (!obj) return;
  if (typeof obj === 'string') {
    encodeOneStyleObject(parseCssInlineString(obj), map);
    return;
  }
  if (typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      encodeOneStyleObject(obj[i], map);
    }
    return;
  }
  const cachedHit = frozenStyleMapCache.get(obj);
  if (cachedHit !== undefined) {
    for (const [k, v] of cachedHit) map.set(k, v);
    return;
  }
  const overlay = getStyleOverlay(obj);
  if (overlay) {
    const cached = getFrozenStyleMap(overlay.base);
    for (const [k, v] of cached) map.set(k, v);
    const single = encodeSingleStyleProp(styleKey(overlay.key), overlay.val);
    if (single !== null) {
      map.set(single.keyId, { value: single.value, unit: single.unit });
      return;
    }
    encodePlainStyleObject({ [overlay.key]: overlay.val }, map);
    return;
  }
  if (Object.isFrozen(obj)) {
    const cached = getFrozenStyleMap(obj);
    for (const [k, v] of cached) map.set(k, v);
    return;
  }
  encodePlainStyleObject(obj, map);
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
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const k = styleKey(keys[i]);
    const v = obj[keys[i]];
    if (v === undefined || v === null) continue;

    // RN / CSS shorthands
    if (k === 'padding') {
      const box = parseBoxShorthand(v);
      if (box) {
        map.set(STYLE_KEY.paddingTop, box[0]);
        map.set(STYLE_KEY.paddingRight, box[1]);
        map.set(STYLE_KEY.paddingBottom, box[2]);
        map.set(STYLE_KEY.paddingLeft, box[3]);
      }
      continue;
    }
    if (k === 'paddingHorizontal') {
      const d = parseDim(v);
      if (d) {
        map.set(STYLE_KEY.paddingLeft, d);
        map.set(STYLE_KEY.paddingRight, d);
      }
      continue;
    }
    if (k === 'paddingVertical') {
      const d = parseDim(v);
      if (d) {
        map.set(STYLE_KEY.paddingTop, d);
        map.set(STYLE_KEY.paddingBottom, d);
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
      }
      continue;
    }
    if (k === 'marginHorizontal') {
      const d = parseDim(v);
      if (d) {
        map.set(STYLE_KEY.marginLeft, d);
        map.set(STYLE_KEY.marginRight, d);
      }
      continue;
    }
    if (k === 'marginVertical') {
      const d = parseDim(v);
      if (d) {
        map.set(STYLE_KEY.marginTop, d);
        map.set(STYLE_KEY.marginBottom, d);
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
      }
      continue;
    }
    if (k === 'flex' && typeof v === 'string') {
      parseFlexShorthand(v, map);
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
          const c = tryParseColor(v);
          if (c !== null) {
            map.set(STYLE_KEY.backgroundColor, { value: c, unit: UNIT_POINT });
          }
        }
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        map.set(STYLE_KEY.backgroundColor, { value: v >>> 0, unit: UNIT_POINT });
      }
      continue;
    }
    if (k === 'fontWeight') {
      const w = typeof v === 'number' ? v : (FONT_WEIGHT_MAP[String(v).toLowerCase()] ?? parseInt(String(v), 10));
      if (!Number.isNaN(w)) map.set(STYLE_KEY.fontWeight, { value: w, unit: UNIT_POINT });
      continue;
    }

    const keyId = STYLE_KEY[k];
    if (keyId === undefined) continue;

    if (COLOR_KEYS.has(k)) {
      const c = tryParseColor(v);
      if (c !== null) map.set(keyId, { value: c, unit: UNIT_POINT });
      continue;
    }
    if (k in ENUM_TABLES) {
      const code = typeof v === 'number' ? v : ENUM_TABLES[k][String(v).toLowerCase()];
      if (code !== undefined) {
        map.set(keyId, { value: code, unit: UNIT_POINT });
      }
      continue;
    }
    const d = parseDim(v);
    if (d) {
      map.set(keyId, d);
    }
  }
}

/**
 * Encode `props.style` (object OR nested RN style array) plus top-level style-like props
 * (`numberOfLines`, `lineColor`, `listItemCount`, `listItemHeight`, `listHorizontal`, `listFlags`, `resizeMode`).
 */
export function encodePropsStyles(props) {
  if (!props) return new Map();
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
    if (cached !== undefined) return cached;
    if (Object.isFrozen(style) && getStyleOverlay(style) === undefined) {
      cached = new Map();
      encodePlainStyleObject(style, cached);
      frozenStyleMapCache.set(style, cached);
      return cached;
    }
  }
  const map = new Map();
  if (props.style) {
    encodeOneStyleObject(props.style, map);
  }
  if (props.numberOfLines !== undefined && props.numberOfLines !== null) {
    map.set(STYLE_KEY.numberOfLines, { value: Number(props.numberOfLines), unit: UNIT_POINT });
  }
  if (props.lineColor !== undefined && props.lineColor !== null) {
    map.set(STYLE_KEY.lineColor, { value: parseColor(props.lineColor), unit: UNIT_POINT });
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
