// Numeric CSS transforms: a `style.transform` value built from numbers instead of a string.
//
//   import { transform } from '@bake-native/core';
//   <div style={{ transform: transform().translate(x, y).rotate(deg).scale(s) }} />
//
// The value is its CSS text wherever a string is expected (`String(t)`, `t.toJSON()`): the web
// (Octane writes `"" + value` into the element's style) and the build-time snapshot bake see
// `translate(12.5px, 40px) rotate(30deg) scale(0.8)`. Native: an update whose only change is such
// a transform crosses to the core as its numbers (batch op `set-transform`), so neither JS nor the
// core builds or parses the text; the core prints the numbers back as the same text, so the node,
// its computed style and what the web renders are what the string would give.
//
// Each method appends a function and returns the same object: build a new value for every change
// (a signal or prop compares values by identity) and do not change it once it is set.

const TRANSLATE = 1;
const SCALE = 2;
const ROTATE = 3;
const EMPTY_TRANSFORM = Object.freeze([]);

export class Transform {
  constructor() {
    /** [kind, x, y, ...]: lazily materialized when pure-translate fast path is not enough. */
    this._ops = EMPTY_TRANSFORM;
    this._pure = 0;
    this._tx = 0;
    this._ty = 0;
  }
  get $$bakeTransform() {
    if (this._pure === 1) {
      this._ops = [TRANSLATE, this._tx, this._ty];
      this._pure = 0;
    }
    return this._ops;
  }
  set $$bakeTransform(v) {
    this._pure = 0;
    this._ops = v;
  }
  /** `translate(<x>px, <y>px)` */
  translate(x, y = 0) {
    if (this._pure === 0 && this._ops === EMPTY_TRANSFORM) {
      this._pure = 1;
      this._tx = x;
      this._ty = y;
    } else {
      if (this._pure === 1) {
        this._ops = [TRANSLATE, this._tx, this._ty, TRANSLATE, x, y];
        this._pure = 0;
      } else {
        this._ops.push(TRANSLATE, x, y);
      }
    }
    return this;
  }
  /** `scale(<x>)`, or `scale(<x>, <y>)` when they differ */
  scale(x, y = x) {
    if (this._pure === 1) {
      this._ops = [TRANSLATE, this._tx, this._ty, SCALE, x, y];
      this._pure = 0;
    } else if (this._ops === EMPTY_TRANSFORM) {
      this._ops = [SCALE, x, y];
    } else {
      this._ops.push(SCALE, x, y);
    }
    return this;
  }
  /** `rotate(<deg>deg)` */
  rotate(deg) {
    if (this._pure === 1) {
      this._ops = [TRANSLATE, this._tx, this._ty, ROTATE, deg, 0];
      this._pure = 0;
    } else if (this._ops === EMPTY_TRANSFORM) {
      this._ops = [ROTATE, deg, 0];
    } else {
      this._ops.push(ROTATE, deg, 0);
    }
    return this;
  }
  /** The CSS text (`none` without functions). bake-core `Transform::text` prints the same. */
  toString() {
    if (this._pure === 1) return 'translate(' + this._tx + 'px, ' + this._ty + 'px)';
    const f = this._ops;
    if (f.length === 0) return 'none';
    let s = '';
    for (let i = 0; i < f.length; i += 3) {
      if (i > 0) s += ' ';
      const k = f[i];
      const x = f[i + 1];
      const y = f[i + 2];
      if (k === TRANSLATE) s += 'translate(' + x + 'px, ' + y + 'px)';
      else if (k === SCALE) s += x === y ? 'scale(' + x + ')' : 'scale(' + x + ', ' + y + ')';
      else s += 'rotate(' + x + 'deg)';
    }
    return s;
  }
  toJSON() {
    return this.toString();
  }
}

const STEP = /^(translate[XYZ]|scale[XYZ]?|(rotateZ?|skew[XY]))$/;

/**
 * The CSS text of a transform written as steps, `[{ translateX: 10 }, { rotate: '45deg' }]`. It takes the
 * names that signal/style-transform.js encodes for native.
 */
export function transformText(steps) {
  const out = [];
  for (const step of steps) {
    for (const name in step) {
      const value = step[name];
      const kind = value == null ? null : STEP.exec(name);
      if (kind === null) continue;
      const unit = typeof value !== 'number' ? '' : name.startsWith('translate') ? 'px' : kind[2] ? 'deg' : '';
      out.push(name + '(' + value + unit + ')');
    }
  }
  return out.join(' ') || 'none';
}

/** A new, empty transform (`none`); chain `translate` / `rotate` / `scale` onto it. */
export function transform() {
  return new Transform();
}

// Own keys, each a defined value equal (===) in both, except `except`, which both have.
function sameExcept(a, b, except) {
  let n = 0;
  for (const k in b) {
    n++;
    if (k !== except && (b[k] === undefined || b[k] !== a[k])) return false;
  }
  for (const k in a) n--;
  return n === 0 && except in a;
}

/**
 * Host props `next` are `previous` with only the inline `style.transform` changed, to a string
 * or a numeric transform (the native host runtime sends such an update as `set-transform`).
 * @internal
 */
export function isTransformOnlyUpdate(previous, next) {
  if (previous === null || typeof previous !== 'object' || !sameExcept(previous, next, 'style')) return false;
  const a = previous.style;
  const b = next.style;
  if (
    a === null ||
    b === null ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) ||
    Array.isArray(b)
  )
    return false;
  const t = b.transform;
  if (t === a.transform || !isTransformValue(t)) return false;
  return sameExcept(a, b, 'transform');
}

/**
 * A `style.transform` value `set-transform` carries: CSS text or a numeric transform.
 * @internal
 */
export function isTransformValue(t) {
  return (
    typeof t === 'string' ||
    (t !== null && typeof t === 'object' && (t._pure === 1 || Array.isArray(t.$$bakeTransform)))
  );
}
