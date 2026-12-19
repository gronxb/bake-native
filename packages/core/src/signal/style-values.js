function splitCssDeclarations(cssText) {
  const decls = [];
  let start = 0;
  let quote = 0;
  let parenDepth = 0;
  for (let i = 0; i < cssText.length; i++) {
    const ch = cssText.charCodeAt(i);
    if (quote !== 0) {
      if (ch === 92) {
        i++;
      } else if (ch === quote) {
        quote = 0;
      }
      continue;
    }
    if (ch === 34 || ch === 39) {
      quote = ch;
    } else if (ch === 40) {
      parenDepth++;
    } else if (ch === 41) {
      if (parenDepth > 0) parenDepth--;
    } else if (ch === 59 && parenDepth === 0) {
      decls.push(cssText.slice(start, i));
      start = i + 1;
    }
  }
  decls.push(cssText.slice(start));
  return decls;
}

export function parseCssInlineString(cssText) {
  const out = {};
  if (typeof cssText !== 'string') return out;
  const decls = splitCssDeclarations(cssText);
  for (let i = 0; i < decls.length; i++) {
    const d = decls[i].trim();
    const colon = d.indexOf(':');
    if (colon <= 0) continue;
    const rawKey = d.slice(0, colon).trim();
    const val = d.slice(colon + 1).trim();
    if (!val) continue;
    if (rawKey.startsWith('--')) {
      if (rawKey in out) delete out[rawKey];
      out[rawKey] = val;
    } else {
      const camel = rawKey.toLowerCase().replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      if (camel in out) delete out[camel];
      out[camel] = val;
    }
  }
  return out;
}

export function normalizeTransformProp(t) {
  if (typeof t === 'string') return t;
  if (t && typeof t === 'object' && Array.isArray(t.$$bakeTransform)) {
    const f = t.$$bakeTransform;
    const parts = [];
    for (let i = 0; i < f.length; i += 3) {
      const k = f[i];
      if (k === 1) parts.push(`translate(${f[i + 1]}px, ${f[i + 2]}px)`);
      else if (k === 2) parts.push(`scale(${f[i + 1]}, ${f[i + 2]})`);
      else if (k === 3) parts.push(`rotate(${f[i + 1]}deg)`);
    }
    return parts.join(' ');
  }
  return t;
}

function mulAffine2D(m, a2, b2, c2, d2, e2, f2) {
  const [a1, b1, c1, d1, e1, f1] = m;
  m[0] = a1 * a2 + c1 * b2;
  m[1] = b1 * a2 + d1 * b2;
  m[2] = a1 * c2 + c1 * d2;
  m[3] = b1 * c2 + d1 * d2;
  m[4] = a1 * e2 + c1 * f2 + e1;
  m[5] = b1 * e2 + d1 * f2 + f1;
}

const CSS_NUM_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

function parseStrictCssNum(s) {
  if (!CSS_NUM_RE.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseStrictCssPx(raw) {
  const s = raw.toLowerCase();
  if (s.endsWith('px')) return parseStrictCssNum(s.slice(0, -2));
  const n = parseStrictCssNum(s);
  return n === 0 ? 0 : null;
}

function parseStrictCssAngleRad(raw) {
  const s = raw.toLowerCase();
  if (s.endsWith('grad')) {
    const n = parseStrictCssNum(s.slice(0, -4));
    return n === null ? null : (n * Math.PI) / 200;
  }
  if (s.endsWith('turn')) {
    const n = parseStrictCssNum(s.slice(0, -4));
    return n === null ? null : n * Math.PI * 2;
  }
  if (s.endsWith('rad')) return parseStrictCssNum(s.slice(0, -3));
  if (s.endsWith('deg')) {
    const n = parseStrictCssNum(s.slice(0, -3));
    return n === null ? null : (n * Math.PI) / 180;
  }
  const n = parseStrictCssNum(s);
  return n === 0 ? 0 : null;
}

function parseAngleRad(val) {
  if (typeof val === 'number') return (val * Math.PI) / 180;
  if (typeof val !== 'string') return 0;
  const s = val.trim().toLowerCase();
  if (s.endsWith('grad')) return ((parseFloat(s) || 0) * Math.PI) / 200;
  if (s.endsWith('rad')) return parseFloat(s) || 0;
  if (s.endsWith('turn')) return (parseFloat(s) || 0) * Math.PI * 2;
  return ((parseFloat(s) || 0) * Math.PI) / 180;
}

function parsePxNum(val) {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') return parseFloat(val) || 0;
  return 0;
}

const CSS_FN_SPEC = {
  translate: [1, 2, parseStrictCssPx],
  translate3d: [3, 3, parseStrictCssPx],
  translatex: [1, 1, parseStrictCssPx],
  translatey: [1, 1, parseStrictCssPx],
  scale: [1, 2, parseStrictCssNum],
  scale3d: [3, 3, parseStrictCssNum],
  scalex: [1, 1, parseStrictCssNum],
  scaley: [1, 1, parseStrictCssNum],
  rotate: [1, 1, parseStrictCssAngleRad],
  rotatez: [1, 1, parseStrictCssAngleRad],
  skew: [1, 2, parseStrictCssAngleRad],
  skewx: [1, 1, parseStrictCssAngleRad],
  skewy: [1, 1, parseStrictCssAngleRad],
  matrix: [6, 6, parseStrictCssNum],
};

function composeCssTransformString(trimmed) {
  if (!trimmed || trimmed.toLowerCase() === 'none') return [1, 0, 0, 1, 0, 0];
  const m = [1, 0, 0, 1, 0, 0];
  const re = /\s*([a-zA-Z0-9]+)\(([^()]*)\)/y;
  let pos = 0;
  while (pos < trimmed.length) {
    re.lastIndex = pos;
    const match = re.exec(trimmed);
    if (!match) return null;
    pos = re.lastIndex;
    const fn = match[1].toLowerCase();
    const spec = CSS_FN_SPEC[fn];
    if (!spec) return null;
    const args = match[2].split(',').map((s) => s.trim());
    const [minArgs, maxArgs, parseArg] = spec;
    if (args.length < minArgs || args.length > maxArgs) return null;
    const vals = [];
    for (let i = 0; i < args.length; i++) {
      const v = parseArg(args[i]);
      if (v === null) return null;
      vals.push(v);
    }
    if (fn === 'translate' || fn === 'translate3d') {
      mulAffine2D(m, 1, 0, 0, 1, vals[0], vals.length > 1 ? vals[1] : 0);
    } else if (fn === 'translatex') {
      mulAffine2D(m, 1, 0, 0, 1, vals[0], 0);
    } else if (fn === 'translatey') {
      mulAffine2D(m, 1, 0, 0, 1, 0, vals[0]);
    } else if (fn === 'scale' || fn === 'scale3d') {
      mulAffine2D(m, vals[0], 0, 0, vals.length > 1 ? vals[1] : vals[0], 0, 0);
    } else if (fn === 'scalex') {
      mulAffine2D(m, vals[0], 0, 0, 1, 0, 0);
    } else if (fn === 'scaley') {
      mulAffine2D(m, 1, 0, 0, vals[0], 0, 0);
    } else if (fn === 'rotate' || fn === 'rotatez') {
      const cos = Math.cos(vals[0]);
      const sin = Math.sin(vals[0]);
      mulAffine2D(m, cos, sin, -sin, cos, 0, 0);
    } else if (fn === 'skew') {
      mulAffine2D(m, 1, vals.length > 1 ? Math.tan(vals[1]) : 0, Math.tan(vals[0]), 1, 0, 0);
    } else if (fn === 'skewx') {
      mulAffine2D(m, 1, 0, Math.tan(vals[0]), 1, 0, 0);
    } else if (fn === 'skewy') {
      mulAffine2D(m, 1, Math.tan(vals[0]), 0, 1, 0, 0);
    } else {
      mulAffine2D(m, vals[0], vals[1], vals[2], vals[3], vals[4], vals[5]);
    }
  }
  return m;
}

export function composeBakeTransformMatrix(t) {
  if (t == null) return null;
  if (typeof t === 'object' && Array.isArray(t.$$bakeTransform)) {
    const f = t.$$bakeTransform;
    const m = [1, 0, 0, 1, 0, 0];
    for (let i = 0; i < f.length; i += 3) {
      const k = f[i];
      const x = f[i + 1];
      const y = f[i + 2];
      if (k === 1) {
        mulAffine2D(m, 1, 0, 0, 1, x, y);
      } else if (k === 2) {
        mulAffine2D(m, x, 0, 0, y, 0, 0);
      } else if (k === 3) {
        const rad = (x * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        mulAffine2D(m, cos, sin, -sin, cos, 0, 0);
      } else if (k === 4) {
        const tx = Math.tan((x * Math.PI) / 180);
        const ty = Math.tan((y * Math.PI) / 180);
        mulAffine2D(m, 1, ty, tx, 1, 0, 0);
      }
    }
    return m;
  }
  if (typeof t === 'string') {
    return composeCssTransformString(t.trim());
  }
  if (Array.isArray(t)) {
    const m = [1, 0, 0, 1, 0, 0];
    for (let i = 0; i < t.length; i++) {
      const item = t[i];
      if (!item || typeof item !== 'object') continue;
      if (item.translateX !== undefined) mulAffine2D(m, 1, 0, 0, 1, parsePxNum(item.translateX), 0);
      if (item.translateY !== undefined) mulAffine2D(m, 1, 0, 0, 1, 0, parsePxNum(item.translateY));
      if (item.scale !== undefined) {
        const s = Number(item.scale);
        if (Number.isFinite(s)) mulAffine2D(m, s, 0, 0, s, 0, 0);
      }
      if (item.scaleX !== undefined) {
        const sx = Number(item.scaleX);
        if (Number.isFinite(sx)) mulAffine2D(m, sx, 0, 0, 1, 0, 0);
      }
      if (item.scaleY !== undefined) {
        const sy = Number(item.scaleY);
        if (Number.isFinite(sy)) mulAffine2D(m, 1, 0, 0, sy, 0, 0);
      }
      if (item.rotate !== undefined) {
        const rad = parseAngleRad(item.rotate);
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        mulAffine2D(m, cos, sin, -sin, cos, 0, 0);
      }
      if (item.skewX !== undefined) mulAffine2D(m, 1, 0, Math.tan(parseAngleRad(item.skewX)), 1, 0, 0);
      if (item.skewY !== undefined) mulAffine2D(m, 1, Math.tan(parseAngleRad(item.skewY)), 0, 1, 0, 0);
      if (Array.isArray(item.matrix) && item.matrix.length >= 6) {
        const v = item.matrix;
        mulAffine2D(m, v[0], v[1], v[2], v[3], v[4], v[5]);
      }
    }
    return m;
  }
  return null;
}
