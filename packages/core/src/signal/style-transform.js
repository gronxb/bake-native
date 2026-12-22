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
  if (typeof raw === 'number' && !Number.isFinite(raw)) return null;
  if (typeof raw === 'string' && raw.trim().toLowerCase() === 'auto') return null;
  const d = parseDim(raw);
  return d && Number.isFinite(d.value) ? d : null;
}

/**
 * Encode React Native transform arrays and CSS transform strings into direct numeric style entries.
 * Pure-Z / 3D functions (`translateZ`, `scaleZ`, `translate3d`, `scale3d`) match `bake-css`
 * validation and emit an identity 2D slot when no 2D component is already present so `bake-core`
 * marks `has_transform` and establishes a `position: fixed` containing block per CSS Transforms.
 */
export function encodeTransform(transform, map, { styleKey, parseDim, parseAngle, unitPoint, unitDeg }) {
  if (
    transform &&
    typeof transform === 'object' &&
    !Array.isArray(transform) &&
    (transform._pure === 1 || Array.isArray(transform.$$bakeTransform))
  ) {
    if (transform._pure === 1) {
      if (Number.isFinite(transform._tx) && Number.isFinite(transform._ty)) {
        map.set(styleKey.translateX, { value: transform._tx, unit: unitPoint });
        map.set(styleKey.translateY, { value: transform._ty, unit: unitPoint });
      }
      return;
    }
    const ops = transform.$$bakeTransform;
    for (let i = 0; i + 2 < ops.length; i += 3) {
      const kind = ops[i];
      const x = ops[i + 1];
      const y = ops[i + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (kind === 1) {
        map.set(styleKey.translateX, { value: x, unit: unitPoint });
        map.set(styleKey.translateY, { value: y, unit: unitPoint });
      } else if (kind === 2) {
        map.set(styleKey.scaleX, { value: x, unit: unitPoint });
        map.set(styleKey.scaleY, { value: y, unit: unitPoint });
      } else if (kind === 3) {
        map.set(styleKey.rotate, { value: x, unit: unitDeg });
      }
    }
    return;
  }
  if (Array.isArray(transform)) {
    for (let i = 0; i < transform.length; i++) {
      const item = transform[i];
      if (!item || typeof item !== 'object') continue;
      if (item.translateX !== undefined) {
        const d = parseTransformDim(item.translateX, parseDim);
        if (d) map.set(styleKey.translateX, d);
      }
      if (item.translateY !== undefined) {
        const d = parseTransformDim(item.translateY, parseDim);
        if (d) map.set(styleKey.translateY, d);
      }
      if (item.translateZ !== undefined) {
        if (parseTransformDim(item.translateZ, parseDim) && !map.has(styleKey.translateX)) {
          map.set(styleKey.translateX, { value: 0, unit: unitPoint });
        }
      }
      if (item.scale !== undefined) {
        const s = parseScaleNum(item.scale);
        if (s !== null) {
          map.set(styleKey.scaleX, { value: s, unit: unitPoint });
          map.set(styleKey.scaleY, { value: s, unit: unitPoint });
        }
      }
      if (item.scaleX !== undefined) {
        const sx = parseScaleNum(item.scaleX);
        if (sx !== null) map.set(styleKey.scaleX, { value: sx, unit: unitPoint });
      }
      if (item.scaleY !== undefined) {
        const sy = parseScaleNum(item.scaleY);
        if (sy !== null) map.set(styleKey.scaleY, { value: sy, unit: unitPoint });
      }
      if (item.scaleZ !== undefined) {
        if (parseScaleNum(item.scaleZ) !== null && !map.has(styleKey.scaleX)) {
          map.set(styleKey.scaleX, { value: 1, unit: unitPoint });
        }
      }
      if (item.rotate !== undefined) {
        const a = parseAngle(item.rotate);
        if (a) map.set(styleKey.rotate, a);
      }
      if (item.rotateZ !== undefined) {
        const a = parseAngle(item.rotateZ);
        if (a) map.set(styleKey.rotate, a);
      }
      if (item.skewX !== undefined) {
        const a = parseAngle(item.skewX);
        if (a) map.set(styleKey.skewX, a);
      }
      if (item.skewY !== undefined) {
        const a = parseAngle(item.skewY);
        if (a) map.set(styleKey.skewY, a);
      }
    }
    return;
  }
  if (typeof transform === 'string') {
    const re = /([a-zA-Z0-9]+)\(([^)]*)\)/g;
    let m;
    while ((m = re.exec(transform)) !== null) {
      const fn = m[1].toLowerCase();
      const args = m[2].split(',').map((s) => s.trim());
      if (fn === 'translate') {
        if (args.length < 1 || args.length > 2) continue;
        const dx = parseTransformDim(args[0], parseDim);
        const dy = args.length === 2 ? parseTransformDim(args[1], parseDim) : { value: 0, unit: unitPoint };
        if (dx && dy) {
          map.set(styleKey.translateX, dx);
          map.set(styleKey.translateY, dy);
        }
      } else if (fn === 'translate3d') {
        if (args.length !== 3) continue;
        const dx = parseTransformDim(args[0], parseDim);
        const dy = parseTransformDim(args[1], parseDim);
        const dz = parseTransformDim(args[2], parseDim);
        if (dx && dy && dz) {
          map.set(styleKey.translateX, dx);
          map.set(styleKey.translateY, dy);
        }
      } else if (fn === 'translatex') {
        if (args.length !== 1) continue;
        const dx = parseTransformDim(args[0], parseDim);
        if (dx) map.set(styleKey.translateX, dx);
      } else if (fn === 'translatey') {
        if (args.length !== 1) continue;
        const dy = parseTransformDim(args[0], parseDim);
        if (dy) map.set(styleKey.translateY, dy);
      } else if (fn === 'translatez') {
        if (args.length !== 1) continue;
        if (parseTransformDim(args[0], parseDim) && !map.has(styleKey.translateX)) {
          map.set(styleKey.translateX, { value: 0, unit: unitPoint });
        }
      } else if (fn === 'scale') {
        if (args.length < 1 || args.length > 2) continue;
        const sx = parseScaleNum(args[0]);
        const sy = args.length === 2 ? parseScaleNum(args[1]) : sx;
        if (sx !== null && sy !== null) {
          map.set(styleKey.scaleX, { value: sx, unit: unitPoint });
          map.set(styleKey.scaleY, { value: sy, unit: unitPoint });
        }
      } else if (fn === 'scale3d') {
        if (args.length !== 3) continue;
        const sx = parseScaleNum(args[0]);
        const sy = parseScaleNum(args[1]);
        const sz = parseScaleNum(args[2]);
        if (sx !== null && sy !== null && sz !== null) {
          map.set(styleKey.scaleX, { value: sx, unit: unitPoint });
          map.set(styleKey.scaleY, { value: sy, unit: unitPoint });
        }
      } else if (fn === 'scalex') {
        if (args.length !== 1) continue;
        const sx = parseScaleNum(args[0]);
        if (sx !== null) map.set(styleKey.scaleX, { value: sx, unit: unitPoint });
      } else if (fn === 'scaley') {
        if (args.length !== 1) continue;
        const sy = parseScaleNum(args[0]);
        if (sy !== null) map.set(styleKey.scaleY, { value: sy, unit: unitPoint });
      } else if (fn === 'scalez') {
        if (args.length !== 1) continue;
        if (parseScaleNum(args[0]) !== null && !map.has(styleKey.scaleX)) {
          map.set(styleKey.scaleX, { value: 1, unit: unitPoint });
        }
      } else if (fn === 'rotate' || fn === 'rotatez') {
        if (args.length !== 1) continue;
        const a = parseAngle(args[0]);
        if (a) map.set(styleKey.rotate, a);
      } else if (fn === 'skewx') {
        if (args.length !== 1) continue;
        const a = parseAngle(args[0]);
        if (a) map.set(styleKey.skewX, a);
      } else if (fn === 'skewy') {
        if (args.length !== 1) continue;
        const a = parseAngle(args[0]);
        if (a) map.set(styleKey.skewY, a);
      }
    }
  }
}
