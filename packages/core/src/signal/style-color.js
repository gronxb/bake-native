// Pure inline color parsing and CSS Color 4 `currentColor` encoding helpers for Signal styles.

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
  maroon: 0xff800000,
  fuchsia: 0xffff00ff,
  lime: 0xff00ff00,
  olive: 0xff808000,
  aqua: 0xff00ffff,
};

export const COLOR_KEYS = new Set([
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

function hexDigit(c) {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 97 && c <= 102) return c - 87;
  if (c >= 65 && c <= 70) return c - 55;
  return -1;
}

const colorCache = new Map();

/**
 * True when `input` is the CSS Color 4 `currentColor` keyword (ASCII case-insensitive,
 * ignoring surrounding whitespace). Rejects invalid suffixes or `!important`.
 */
export function isCurrentColor(input) {
  if (typeof input !== 'string') return false;
  const len = input.length;
  if (len < 12) return false;
  if (len === 12) {
    const first = input.charCodeAt(0);
    if (first !== 99 && first !== 67) return false;
    return input.toLowerCase() === 'currentcolor';
  }
  return input.trim().toLowerCase() === 'currentcolor';
}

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

/**
 * Encode an inline color value into a `{ value, unit }` Signal style entry:
 * - CSS `currentColor` (case-insensitive) -> `{ value: 0, unit: unitAuto }`
 * - Concrete ARGB color literal / number  -> `{ value: argb, unit: unitPoint }`
 * - Unsupported / invalid / CSS function  -> `null` (fail closed)
 */
export function encodeColorEntry(input, unitPoint, unitAuto) {
  if (isCurrentColor(input)) return { value: 0, unit: unitAuto };
  const c = tryParseColor(input);
  return c !== null ? { value: c, unit: unitPoint } : null;
}
