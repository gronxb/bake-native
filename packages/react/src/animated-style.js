import { Transform } from '@bake-native/core';
import { StyleSheet } from './style.js';
import { isAnimated } from './animated-values.js';

const read = (value) => (isAnimated(value) ? value.__getValue() : value);
function opacity(value) {
  const n = Number(read(value) ?? 1);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
}

function numeric(value, kind) {
  if (typeof value === 'number') return value;
  const match = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(px|deg|turn|rad)?$/i.exec(String(value).trim());
  if (!match) return NaN;
  const n = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  if (!unit) return n;
  if (kind === 'translate') return unit === 'px' ? n : NaN;
  if (kind !== 'rotate') return NaN;
  if (unit === 'turn') return n * 360;
  if (unit === 'rad') return (n * 180) / Math.PI;
  return unit === 'deg' ? n : NaN;
}

function transform(ops) {
  const result = new Transform();
  for (const [key, input] of ops) {
    const kind = key.startsWith('translate') ? 'translate' : key.startsWith('rotate') ? 'rotate' : 'scale';
    const v = numeric(read(input), kind);
    // Layout-dependent units (such as percentages) need the CSS path.
    if (!Number.isFinite(v)) return cssTransform(ops);
    switch (key) {
      case 'translateX':
      case 'translateY':
        if (key === 'translateX') result.translate(v, 0);
        else result.translate(0, v);
        break;
      case 'scale':
        result.scale(v);
        break;
      case 'scaleX':
        result.scale(v, 1);
        break;
      case 'scaleY':
        result.scale(1, v);
        break;
      case 'rotate':
      case 'rotateZ':
        result.rotate(v);
        break;
      default:
        return cssTransform(ops);
    }
  }
  return result;
}

function cssTransform(ops) {
  return ops
    .map(([key, input]) => {
      const value = read(input);
      const v = typeof value === 'number' && !Number.isFinite(value) ? (key.startsWith('scale') ? 1 : 0) : value;
      const unit =
        typeof v !== 'number' ? '' : key.startsWith('translate') ? 'px' : key.startsWith('rotate') ? 'deg' : '';
      return key + '(' + v + unit + ')';
    })
    .join(' ');
}

// Keep both the initial snapshot (including server rendering) and readers for
// the properties that can change independently of React.
export function resolveAnimatedStyle(style) {
  const snapshot = { ...StyleSheet.flatten(style) };
  const bindings = new Map();
  function bind(value, property) {
    if (!isAnimated(value)) return;
    const source = value._source;
    if (!bindings.has(source)) bindings.set(source, { initial: source.__getValue() });
    bindings.get(source)[property] = true;
  }
  const alpha = snapshot.opacity;
  const transformInput = snapshot.transform;
  let ops;
  for (const [key, value] of Object.entries(snapshot)) {
    if (key === 'transform' && Array.isArray(value)) {
      ops = value.flatMap((op) => Object.entries(op));
      for (const [, input] of ops) bind(input, 'transform');
      snapshot.transform = transform(ops);
    } else if (isAnimated(value)) {
      bind(value, key === 'opacity' ? 'opacity' : 'render');
      snapshot[key] = key === 'opacity' ? opacity(value) : read(value);
    }
  }
  return {
    style: snapshot,
    bindings,
    opacityBinding: isAnimated(alpha) ? alpha : undefined,
    transformBinding: ops?.some(([, value]) => isAnimated(value)) ? transformInput : undefined,
    readOpacity: () => opacity(alpha),
    readTransform: () => (ops ? transform(ops) : (snapshot.transform ?? new Transform())),
  };
}
