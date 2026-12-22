import { UNIT_RAD } from './schema.js';

// Stage order matching bake-core Transform2D::compose (native/rust/crates/bake-core/src/transform.rs:106-131):
// M = T(tx, ty) * R(rotate) * Skew(skx, sky) * S(sx, sy).
const BIT_TX = 1;
const BIT_TY = 2;
const BIT_ROT = 4;
const BIT_SKEW = 8;
const BIT_SX = 16;
const BIT_SY = 32;

const OP_TRANSLATE = 1;
const OP_TX = 2;
const OP_TY = 3;
const OP_TZ = 4;
const OP_ROT = 5;
const OP_SKX = 6;
const OP_SKY = 7;
const OP_SCALE = 8;
const OP_SX = 9;
const OP_SY = 10;
const OP_SZ = 11;

// Stage: 0 = translate, 1 = rotate, 2 = skew (single), 3 = scale, -1 = pure-Z 2D identity.
const OP_STAGE = [-1, 0, 0, 0, -1, 1, 2, 2, 3, 3, 3, -1];
const OP_MASK = [
  0,
  BIT_TX | BIT_TY,
  BIT_TX,
  BIT_TY,
  0,
  BIT_ROT,
  BIT_SKEW,
  BIT_SKEW,
  BIT_SX | BIT_SY,
  BIT_SX,
  BIT_SY,
  0,
];

const DIM_UNIT_SUFFIX = ['px', '%', 'px', 'px', 'px', 'vw', 'vh', 'em', 'rem'];

// RN transform array keys: [op, valueKind (0 = dim, 1 = scale, 2 = angle)].
const RN_SPEC = new Map([
  ['translateX', [OP_TX, 0]],
  ['translateY', [OP_TY, 0]],
  ['translateZ', [OP_TZ, 0]],
  ['scale', [OP_SCALE, 1]],
  ['scaleX', [OP_SX, 1]],
  ['scaleY', [OP_SY, 1]],
  ['scaleZ', [OP_SZ, 1]],
  ['rotate', [OP_ROT, 2]],
  ['rotateZ', [OP_ROT, 2]],
  ['skewX', [OP_SKX, 2]],
  ['skewY', [OP_SKY, 2]],
]);

// CSS transform functions: [op, minArgs, maxArgs, valueKind (0 = dim, 1 = scale, 2 = angle)].
const CSS_SPEC = new Map([
  ['translate', [OP_TRANSLATE, 1, 2, 0]],
  ['translate3d', [OP_TRANSLATE, 3, 3, 0]],
  ['translatex', [OP_TX, 1, 1, 0]],
  ['translatey', [OP_TY, 1, 1, 0]],
  ['translatez', [OP_TZ, 1, 1, 0]],
  ['scale', [OP_SCALE, 1, 2, 1]],
  ['scale3d', [OP_SCALE, 3, 3, 1]],
  ['scalex', [OP_SX, 1, 1, 1]],
  ['scaley', [OP_SY, 1, 1, 1]],
  ['scalez', [OP_SZ, 1, 1, 1]],
  ['rotate', [OP_ROT, 1, 1, 2]],
  ['rotatez', [OP_ROT, 1, 1, 2]],
  ['skewx', [OP_SKX, 1, 1, 2]],
  ['skewy', [OP_SKY, 1, 1, 2]],
]);

/**
 * Parse a CSS scale factor: finite number or percentage (`100%` -> `1`, `50%` -> `0.5`).
 * Rejects empty/whitespace strings and non-finite numbers so `scale()` / `scale3d()` do not
 * silently coerce `""` to `0`.
 */
export function parseScaleNum(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  if (s.endsWith('%')) {
    const body = s.slice(0, -1).trim();
    if (!body) return null;
    const n = Number(body);
    return Number.isFinite(n) ? n / 100 : null;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseTransformDim(raw, parseDim) {
  if (typeof raw === 'string' && raw.trim().toLowerCase() === 'auto') return null;
  const d = parseDim(raw);
  return d && Number.isFinite(d.value) ? d : null;
}

function formatDim(d) {
  return `${d.value}${DIM_UNIT_SUFFIX[d.unit]}`;
}

function formatAngle(a) {
  return a.unit === UNIT_RAD ? `${a.value}rad` : `${a.value}deg`;
}

function formatOp(op, a, b) {
  if (op === OP_TRANSLATE) return `translate(${formatDim(a)}, ${formatDim(b)})`;
  if (op === OP_TX) return `translateX(${formatDim(a)})`;
  if (op === OP_TY) return `translateY(${formatDim(a)})`;
  if (op === OP_TZ) return `translateZ(${formatDim(a)})`;
  if (op === OP_ROT) return `rotate(${formatAngle(a)})`;
  if (op === OP_SKX) return `skewX(${formatAngle(a)})`;
  if (op === OP_SKY) return `skewY(${formatAngle(a)})`;
  if (op === OP_SCALE) return a === b ? `scale(${a})` : `scale(${a}, ${b})`;
  if (op === OP_SX) return `scaleX(${a})`;
  if (op === OP_SY) return `scaleY(${a})`;
  return `scaleZ(${a})`;
}

function createCollector(wantCss) {
  let stage = 0;
  let seen = 0;
  let pureZ = 0;
  let canonical = true;
  let tx, ty, rot, skx, sky, sx, sy;
  const cssParts = wantCss ? [] : null;

  return {
    /** Returns `true` when the caller may stop early (non-canonical and CSS text is not needed). */
    add(op, a, b) {
      const opStage = OP_STAGE[op];
      if (opStage < 0) {
        if (pureZ === 0) pureZ = op === OP_TZ ? 1 : 2;
      } else {
        const mask = OP_MASK[op];
        if (opStage < stage || (seen & mask) !== 0) {
          canonical = false;
          if (!wantCss) return true;
        } else {
          stage = opStage;
          seen |= mask;
          if (op === OP_TRANSLATE) {
            tx = a;
            ty = b;
          } else if (op === OP_TX) tx = a;
          else if (op === OP_TY) ty = a;
          else if (op === OP_ROT) rot = a;
          else if (op === OP_SKX) skx = a;
          else if (op === OP_SKY) sky = a;
          else if (op === OP_SCALE) {
            sx = a;
            sy = b;
          } else if (op === OP_SX) sx = a;
          else sy = a;
        }
      }
      if (cssParts) cssParts.push(formatOp(op, a, b));
    },
    finish(map, { styleKey, unitPoint }) {
      if (canonical) {
        if (map) {
          if (seen === 0) {
            if (pureZ === 1) map.set(styleKey.translateX, { value: 0, unit: unitPoint });
            else if (pureZ === 2) map.set(styleKey.scaleX, { value: 1, unit: unitPoint });
          } else {
            if (tx !== undefined) map.set(styleKey.translateX, tx);
            if (ty !== undefined) map.set(styleKey.translateY, ty);
            if (rot !== undefined) map.set(styleKey.rotate, rot);
            if (skx !== undefined) map.set(styleKey.skewX, skx);
            if (sky !== undefined) map.set(styleKey.skewY, sky);
            if (sx !== undefined) map.set(styleKey.scaleX, { value: sx, unit: unitPoint });
            if (sy !== undefined) map.set(styleKey.scaleY, { value: sy, unit: unitPoint });
          }
        }
        return '';
      }
      return cssParts ? cssParts.join(' ') : '';
    },
  };
}

function processTransform(transform, map, wantCss, deps) {
  const { styleKey, parseDim, parseAngle, unitPoint, unitDeg } = deps;

  if (
    transform &&
    typeof transform === 'object' &&
    !Array.isArray(transform) &&
    (transform._pure === 1 || Array.isArray(transform.$$bakeTransform))
  ) {
    if (transform._pure === 1) {
      if (map && Number.isFinite(transform._tx) && Number.isFinite(transform._ty)) {
        map.set(styleKey.translateX, { value: transform._tx, unit: unitPoint });
        map.set(styleKey.translateY, { value: transform._ty, unit: unitPoint });
      }
      return '';
    }
    const ops = transform.$$bakeTransform;
    const col = createCollector(wantCss);
    for (let i = 0; i < ops.length; i += 3) {
      const kind = ops[i];
      const x = ops[i + 1];
      const y = ops[i + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (kind === 1) {
        if (col.add(OP_TRANSLATE, { value: x, unit: unitPoint }, { value: y, unit: unitPoint })) break;
      } else if (kind === 2) {
        if (col.add(OP_SCALE, x, y)) break;
      } else if (kind === 3) {
        if (col.add(OP_ROT, { value: x, unit: unitDeg })) break;
      }
    }
    return col.finish(map, deps);
  }

  if (Array.isArray(transform)) {
    const col = createCollector(wantCss);
    outer: for (let i = 0; i < transform.length; i++) {
      const item = transform[i];
      if (!item || typeof item !== 'object') continue;
      const keys = Object.keys(item);
      for (let j = 0; j < keys.length; j++) {
        const spec = RN_SPEC.get(keys[j]);
        if (!spec) continue;
        const raw = item[keys[j]];
        const [op, kind] = spec;
        const val = kind === 0 ? parseTransformDim(raw, parseDim) : kind === 1 ? parseScaleNum(raw) : parseAngle(raw);
        if (val === null) continue;
        if (col.add(op, val, val)) break outer;
      }
    }
    return col.finish(map, deps);
  }

  if (typeof transform === 'string') {
    const trimmed = transform.trim();
    const col = createCollector(wantCss);
    const re = /\s*([a-zA-Z0-9]+)\(([^()]*)\)/y;
    let pos = 0;
    while (pos < trimmed.length) {
      re.lastIndex = pos;
      const m = re.exec(trimmed);
      if (!m) return '';
      pos = re.lastIndex;
      const spec = CSS_SPEC.get(m[1].toLowerCase());
      if (!spec) return '';
      const [op, minArgs, maxArgs, kind] = spec;
      const args = m[2].split(',');
      if (args.length < minArgs || args.length > maxArgs) return '';
      const parse = kind === 0 ? (s) => parseTransformDim(s.trim(), parseDim) : kind === 1 ? parseScaleNum : parseAngle;
      const a = parse(args[0]);
      if (a === null) return '';
      let b = a;
      if (args.length >= 2) {
        b = parse(args[1]);
        if (b === null) return '';
      } else if (op === OP_TRANSLATE) {
        b = { value: 0, unit: unitPoint };
      }
      if (args.length === 3 && parse(args[2]) === null) return '';
      if (col.add(op, a, b)) break;
    }
    return col.finish(map, deps);
  }

  return '';
}

/**
 * Encode `Transform` builders, RN transform arrays, and CSS transform strings into direct numeric
 * `STYLE_KEY` entries ONLY when operations are strictly in `bake-core`'s canonical composition
 * order (`T -> R -> Skew (single) -> S`) with no repeated axis. Non-canonical or repeated lists
 * emit no direct entries so `encodeTransformFallbackCss` forwards the ordered CSS text instead.
 */
export function encodeTransform(transform, map, deps) {
  processTransform(transform, map, false, deps);
}

/**
 * Return ordered CSS transform text for transforms that cannot be losslessly represented as
 * separate `STYLE_KEY` entries (repeated axes or non-canonical order). Returns `''` for canonical,
 * empty, or invalid transforms.
 */
export function encodeTransformFallbackCss(transform, deps) {
  return processTransform(transform, null, true, deps);
}
