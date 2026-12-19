import { Transform } from '@bake-native/core';
import { StyleSheet } from './style.js';
import { isAnimated } from './animated-values.js';

const read = (value) => (isAnimated(value) ? value.__getValue() : value);
const opacity = (value) => Math.min(1, Math.max(0, Number(read(value))));

function transform(ops) {
  const result = new Transform();
  for (const [key, input] of ops) {
    const v = read(input);
    switch (key) {
      case 'translateX':
      case 'translateY':
        // Percentage translations depend on layout, so retain their CSS units.
        if (typeof v === 'string' && v.endsWith('%')) return cssTransform(ops);
        if (key === 'translateX') result.translate(Number(v), 0);
        else result.translate(0, Number(v));
        break;
      case 'scale':
        result.scale(Number(v));
        break;
      case 'scaleX':
        result.scale(Number(v), 1);
        break;
      case 'scaleY':
        result.scale(1, Number(v));
        break;
      case 'rotate':
      case 'rotateZ':
        result.rotate(typeof v === 'string' && v.endsWith('rad') ? (parseFloat(v) * 180) / Math.PI : parseFloat(v));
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
      const v = read(input);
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
  return { style: snapshot, bindings, readOpacity: () => opacity(alpha), readTransform: () => transform(ops) };
}
