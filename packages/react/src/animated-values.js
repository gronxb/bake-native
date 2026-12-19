function bezier(x1, y1, x2, y2) {
  if (!(x1 >= 0 && x1 <= 1 && x2 >= 0 && x2 <= 1)) throw new RangeError('Bezier x must be in [0, 1]');
  const curve = (t, a, b) => 3 * (1 - t) * t * ((1 - t) * a + t * b) + t ** 3;
  return (x) => {
    if (x === 0 || x === 1) return x;
    let low = 0,
      high = 1;
    for (let i = 0; i < 30; i++) {
      const t = (low + high) / 2;
      if (curve(t, x1, x2) < x) low = t;
      else high = t;
    }
    return curve((low + high) / 2, y1, y2);
  };
}

export const Easing = {
  linear: (t) => t,
  ease: /* @__PURE__ */ bezier(0.42, 0, 1, 1),
  quad: (t) => t * t,
  cubic: (t) => t ** 3,
  in: (fn) => fn,
  out: (fn) => (t) => 1 - fn(1 - t),
  inOut: (fn) => (t) => (t < 0.5 ? fn(2 * t) / 2 : 1 - fn(2 - 2 * t) / 2),
  bezier,
};

const number = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

function interpolator({
  inputRange: xs,
  outputRange: ys,
  extrapolate = 'extend',
  extrapolateLeft = extrapolate,
  extrapolateRight = extrapolate,
}) {
  const last = xs.length - 1;
  if (last < 1 || xs.length !== ys.length || xs.some((x, i) => !Number.isFinite(x) || x < xs[i - 1]))
    throw new RangeError('Expected matching ranges and ascending inputs');
  const strings = typeof ys[0] === 'string';
  const template = strings && ys[0].split(number);
  const values = ys.map((y) => {
    if (!strings && Number.isFinite(y)) return [y];
    if (strings && typeof y === 'string' && template.length > 1) {
      const parts = y.split(number);
      if (parts.length === template.length && parts.every((p, i) => p === template[i])) {
        const numbers = y.match(number).map(Number);
        if (numbers.every(Number.isFinite)) return numbers;
      }
    }
    throw new TypeError('Expected numeric outputs or strings with matching units');
  });
  return (x) => {
    if (typeof x !== 'number') throw new TypeError('Expected numeric interpolation input');
    if (!Number.isFinite(x)) return ys[0];
    const mode = x < xs[0] ? extrapolateLeft : x > xs[last] ? extrapolateRight : 'extend';
    if (mode === 'identity') return strings ? ys[0].replace(number, () => String(x)) : x;
    if (mode === 'clamp') return x < xs[0] ? ys[0] : ys[last];
    let i = 0;
    while (i + 1 < last && x > xs[i + 1]) i++;
    const span = xs[i + 1] - xs[i];
    const t = span === 0 ? Number(x > xs[i]) : (x - xs[i]) / span;
    const mix = (j) => {
      const start = values[i][j],
        end = values[i + 1][j];
      const result = start + t * (end - start);
      return Number.isFinite(result) ? result : t >= 1 ? end : start;
    };
    if (!strings) return mix(0);
    let result = template[0];
    for (let j = 1; j < template.length; j++) result += mix(j - 1) + template[j];
    return result;
  };
}

class AnimatedNode {
  _listeners = new Map();
  _next = 0;
  addListener(cb) {
    const id = String(++this._next);
    this._listeners.set(
      id,
      this._source._subscribe(() => cb({ value: this.__getValue() })),
    );
    return id;
  }
  removeListener(id) {
    this._listeners.get(id)?.();
    this._listeners.delete(id);
  }
  removeAllListeners() {
    for (const remove of this._listeners.values()) remove();
    this._listeners.clear();
  }
  interpolate(config) {
    return new AnimatedInterpolation(this, config);
  }
}

export class AnimatedInterpolation extends AnimatedNode {
  constructor(parent, config) {
    super();
    this._source = parent._source;
    const interpolate = interpolator(config);
    this.__getValue = () => interpolate(parent.__getValue());
  }
}

export class AnimatedValue extends AnimatedNode {
  _source = this;
  _subscriptions = new Set();
  _offset = 0;
  constructor(initial) {
    super();
    this._base = this._initial = Number.isFinite(initial) ? initial : 0;
  }
  __getValue() {
    return this._base + this._offset;
  }
  _subscribe(fn) {
    this._subscriptions.add(fn);
    return () => this._subscriptions.delete(fn);
  }
  _update(value) {
    if (!Number.isFinite(value) || !Number.isFinite(value + this._offset)) return;
    this._base = value;
    for (const notify of [...this._subscriptions]) notify();
  }
  setValue(value) {
    this.stopAnimation();
    this._update(value);
  }
  setOffset(offset) {
    if (!Number.isFinite(offset) || !Number.isFinite(this._base + offset)) return;
    this._offset = offset;
    this._update(this._base);
  }
  flattenOffset() {
    this._base += this._offset;
    this._offset = 0;
  }
  extractOffset() {
    this._offset += this._base;
    this._base = 0;
  }
  stopAnimation(callback) {
    this._animation?.finish(false);
    callback?.(this.__getValue());
  }
}

export const isAnimated = (value) => value instanceof AnimatedNode;
