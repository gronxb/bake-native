// CSS Color 4 / 5 for `bake build`'s native stylesheet lowering: the color
// functions the native engine does not parse (oklch, oklab, lab, lch, color-mix) computed to the
// sRGB value Chromium paints. Colors are [r, g, b, alpha] with r, g, b in 0..1 (unclamped until
// they are written).

export type Color = [number, number, number, number];
type Vec3 = [number, number, number];

const NAMED: Record<string, string | Color> = {
  transparent: [0, 0, 0, 0],
  black: '000',
  white: 'fff',
  red: 'f00',
  lime: '0f0',
  blue: '00f',
  yellow: 'ff0',
  cyan: '0ff',
  aqua: '0ff',
  magenta: 'f0f',
  fuchsia: 'f0f',
  gray: '808080',
  grey: '808080',
  silver: 'c0c0c0',
  maroon: '800000',
  olive: '808000',
  green: '008000',
  purple: '800080',
  teal: '008080',
  navy: '000080',
  orange: 'ffa500',
};

const num = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
const part = new RegExp(`^(${num})(%|deg|rad|grad|turn)?$|^none$`, 'i');

/** Top-level pieces of a function's arguments: split on spaces, commas and `/`. */
function components(text: string): string[] {
  const out: string[] = [];
  let depth = 0,
    start = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && (c === undefined || c === ' ' || c === ',' || c === '/')) {
      if (i > start) out.push(text.slice(start, i));
      if (c === '/') out.push('/');
      start = i + 1;
    }
  }
  return out;
}

function value(token: string, percentOf: number | null, angle = false): number | null {
  const m = part.exec(token);
  if (!m) return null;
  if (m[0].toLowerCase() === 'none') return 0;
  const n = Number(m[1]),
    unit = (m[2] ?? '').toLowerCase();
  if (unit === '%') return percentOf === null ? null : (n * percentOf) / 100;
  if (unit === '') return n;
  if (!angle) return null;
  return unit === 'deg' ? n : unit === 'rad' ? (n * 180) / Math.PI : unit === 'grad' ? n * 0.9 : n * 360;
}

const linear = (c: number): number =>
  Math.abs(c) <= 0.04045 ? c / 12.92 : Math.sign(c) * ((Math.abs(c) + 0.055) / 1.055) ** 2.4;
const gamma = (c: number): number =>
  Math.abs(c) <= 0.0031308 ? c * 12.92 : Math.sign(c) * (1.055 * Math.abs(c) ** (1 / 2.4) - 0.055);
const mul = (m: number[][], [a, b, c]: number[]): Vec3 => m.map((row) => row[0] * a + row[1] * b + row[2] * c) as Vec3;

const LMS_FROM_LINEAR = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const LAB_FROM_LMS = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];
const LMS_FROM_LAB = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
];
const LINEAR_FROM_LMS = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];
const XYZ50_FROM_LINEAR = [
  [0.4360747, 0.3850649, 0.1430804],
  [0.2225045, 0.7168786, 0.0606169],
  [0.0139322, 0.0971045, 0.7141733],
];
const LINEAR_FROM_XYZ50 = [
  [3.1338561, -1.6168667, -0.4906146],
  [-0.9787684, 1.9161415, 0.033454],
  [0.0719453, -0.2289914, 1.4052427],
];
const D50 = [0.96422, 1, 0.82521];

const oklabToRgb = ([l, a, b]: number[]): Vec3 =>
  mul(
    LINEAR_FROM_LMS,
    mul(LMS_FROM_LAB, [l, a, b]).map((v) => v ** 3),
  ).map(gamma) as Vec3;
const rgbToOklab = (rgb: number[]): Vec3 => mul(LAB_FROM_LMS, mul(LMS_FROM_LINEAR, rgb.map(linear)).map(Math.cbrt));
function labToRgb([l, a, b]: number[]): Vec3 {
  const fy = (l + 16) / 116,
    fx = a / 500 + fy,
    fz = fy - b / 200;
  const f = (t: number): number => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));
  return mul(LINEAR_FROM_XYZ50, [f(fx) * D50[0], (l > 8 ? fy ** 3 : l / (24389 / 27)) * D50[1], f(fz) * D50[2]]).map(
    gamma,
  ) as Vec3;
}
function rgbToLab(rgb: number[]): Vec3 {
  const [x, y, z] = mul(XYZ50_FROM_LINEAR, rgb.map(linear)).map((v, i) => v / D50[i]);
  const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
const polar = ([l, a, b]: number[]): Vec3 => [
  l,
  Math.hypot(a, b),
  ((((Math.atan2(b, a) * 180) / Math.PI) % 360) + 360) % 360,
];
const rect = ([l, c, h]: number[]): Vec3 => [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
function hslToRgb([h, s, l]: number[]): Vec3 {
  const f = (n: number): number => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

/** A color in CSS text as [r, g, b, alpha], or null when it is not one this module computes
 *  (`currentcolor`, a `var()`, a system color). */
export function parseColor(text: string): Color | null {
  const t = text.trim().toLowerCase();
  if (Object.hasOwn(NAMED, t))
    return typeof NAMED[t] === 'string' ? parseColor('#' + NAMED[t]) : ([...(NAMED[t] as Color)] as Color);
  const hex = /^#([0-9a-f]{3,8})$/.exec(t);
  if (hex && [3, 4, 6, 8].includes(hex[1].length)) {
    const h = hex[1].length < 6 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    return [0, 2, 4, 6].map((i) => (i < h.length ? parseInt(h.slice(i, i + 2), 16) / 255 : 1)) as Color;
  }
  const fn = /^([a-z-]+)\((.*)\)$/s.exec(t);
  if (!fn) return null;
  const args = components(fn[2].trim());
  const slash = args.indexOf('/');
  const legacyAlpha = slash < 0 && args.length === 4 ? args[3] : null;
  const body = slash < 0 ? args.slice(0, 3) : args.slice(0, slash);
  const alphaText = slash < 0 ? legacyAlpha : args[slash + 1];
  if (body.length !== 3 || (slash >= 0 && args.length !== slash + 2)) return null;
  const alpha = alphaText == null ? 1 : value(alphaText, 1);
  if (alpha === null) return null;
  const a = Math.min(1, Math.max(0, alpha));
  const read = (scales: (number | null)[], hue?: number): (number | null)[] =>
    body.map((p, i) => value(p, scales[i], i === hue));
  let rgb: Vec3 | null;
  switch (fn[1]) {
    case 'rgb':
    case 'rgba': {
      const v = read([255, 255, 255]);
      rgb = v.includes(null) ? null : ((v as number[]).map((c) => c / 255) as Vec3);
      break;
    }
    case 'hsl':
    case 'hsla': {
      const v = read([null, 1, 1], 0);
      // The legacy form writes saturation and lightness as percentages; the modern one may not.
      if (v.includes(null)) return null;
      rgb = hslToRgb([
        ((v[0]! % 360) + 360) % 360,
        /%$/.test(body[1]) ? v[1]! : v[1]! / 100,
        /%$/.test(body[2]) ? v[2]! : v[2]! / 100,
      ]);
      break;
    }
    case 'oklab': {
      const v = read([1, 0.4, 0.4]);
      rgb = v.includes(null) ? null : oklabToRgb(v as number[]);
      break;
    }
    case 'oklch': {
      const v = read([1, 0.4, null], 2);
      rgb = v.includes(null) ? null : oklabToRgb(rect(v as number[]));
      break;
    }
    case 'lab': {
      const v = read([100, 125, 125]);
      rgb = v.includes(null) ? null : labToRgb(v as number[]);
      break;
    }
    case 'lch': {
      const v = read([100, 150, null], 2);
      rgb = v.includes(null) ? null : labToRgb(rect(v as number[]));
      break;
    }
    default:
      return null;
  }
  return rgb && ([...rgb, a] as Color);
}

interface ColorSpace {
  to: (rgb: number[]) => Vec3;
  from: (c: number[]) => Vec3;
  hue?: number;
}

const SPACES: Record<string, ColorSpace> = {
  srgb: { to: (rgb) => rgb as Vec3, from: (c) => c as Vec3 },
  oklab: { to: rgbToOklab, from: oklabToRgb },
  oklch: { to: (rgb) => polar(rgbToOklab(rgb)), from: (c) => oklabToRgb(rect(c)), hue: 2 },
  lab: { to: rgbToLab, from: labToRgb },
  lch: { to: (rgb) => polar(rgbToLab(rgb)), from: (c) => labToRgb(rect(c)), hue: 2 },
};

/** `color-mix(in <space>, a [p], b [q])` for two computed colors: [r, g, b, alpha], or null for
 *  an interpolation space or hue method this module does not compute. Percentages are 0..100. */
export function mixColors(space: string, a: number[], pa: number | null, b: number[], pb: number | null): Color | null {
  const s = SPACES[space];
  if (!s) return null;
  if (pa == null && pb == null) pa = pb = 50;
  else if (pa == null) pa = 100 - pb!;
  else if (pb == null) pb = 100 - pa;
  const sum = pa + pb!;
  if (sum <= 0) return null;
  const wa = pa / sum,
    wb = pb! / sum,
    scale = Math.min(1, sum / 100);
  const ca = s.to(a.slice(0, 3)),
    cb = s.to(b.slice(0, 3));
  if (s.hue !== undefined) {
    // A hue is powerless at zero chroma: the mix takes the other color's hue. Shorter arc otherwise.
    const chroma = (c: number[]): boolean => c[1] > 1e-5;
    if (!chroma(ca)) ca[2] = cb[2];
    if (!chroma(cb)) cb[2] = ca[2];
    const d = cb[2] - ca[2];
    if (d > 180) ca[2] += 360;
    else if (d < -180) cb[2] += 360;
  }
  const alpha = a[3] * wa + b[3] * wb;
  const mixed = ca.map((v, i) => {
    if (i === s.hue) return v * wa + cb[i] * wb;
    return alpha === 0 ? 0 : (v * a[3] * wa + cb[i] * b[3] * wb) / alpha;
  });
  // A fully transparent operand has no color of its own to contribute beyond its premultiplied zero.
  return [...s.from(mixed), alpha * scale] as Color;
}

/** The sRGB text of a computed color, as the native engine reads it. */
export function serializeColor([r, g, b, a]: number[]): string {
  const byte = (c: number): number => Math.round(Math.min(1, Math.max(0, c)) * 255);
  const alpha = Math.round(a * 1000) / 1000;
  return alpha >= 1 ? `rgb(${byte(r)}, ${byte(g)}, ${byte(b)})` : `rgba(${byte(r)}, ${byte(g)}, ${byte(b)}, ${alpha})`;
}
