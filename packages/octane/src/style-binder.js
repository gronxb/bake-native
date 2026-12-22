// One handle for a style with signals: it reads every signal in the style, resolves the value, and
// notifies when one of them changes. The rules are in style-binding.js.
// Why not Octane's own binding for a whole style: that costs +6.7 KB gzip and +48% on 1,000 plain rows.
import { SIGNAL_BINDING_READ, SIGNAL_BINDING_SUBSCRIBE, SIGNAL_HANDLE } from 'octane/signals';
import { transform } from '@bake-native/core';
import { DEPTH, hasSignal, installBinder, isSignal } from './signal-in-style.js';
import { useStyle } from './web-style-hook.tsrx';

const WEB = typeof import.meta !== 'undefined' && import.meta.env?.BAKE_TARGET === 'web';

// `depth` counts the objects around a value, so a value that contains itself ends.
function collect(style, signals, depth = 0) {
  if (style === null || typeof style !== 'object' || depth > DEPTH) return;
  if (isSignal(style)) signals.add(style);
  else if (Array.isArray(style)) for (const item of style) collect(item, signals, depth);
  else for (const key in style) collect(style[key], signals, depth + 1);
}

function resolve(style, values, depth = 0) {
  if (style === null || typeof style !== 'object' || depth > DEPTH) return style;
  if (isSignal(style)) return values.get(style);
  if (Array.isArray(style)) return style.map((item) => resolve(item, values, depth));
  if (!hasSignal(style)) return style;
  if (Array.isArray(style.$$bakeTransform)) return resolveTransform(style.$$bakeTransform, values);
  const out = {};
  for (const key in style) out[key] = resolve(style[key], values, depth + 1);
  return out;
}

const METHODS = [undefined, 'translate', 'scale', 'rotate'];

/** A new `transform()` with the values. A function whose signal has no value is left out. */
function resolveTransform(functions, values) {
  const out = transform();
  for (let i = 0; i < functions.length; i += 3) {
    const x = resolve(functions[i + 1], values);
    const y = resolve(functions[i + 2], values);
    if (x != null && y != null) out[METHODS[functions[i]]](x, y);
  }
  return out;
}

class StyleBinding {
  [SIGNAL_HANDLE] = true;
  kind = 'derived';
  constructor(style, select) {
    this.style = style;
    this.select = select;
    const signals = new Set();
    collect(style, signals);
    this.signals = [...signals];
    this.values = new Map();
    this.last = undefined;
  }
  get() {
    return this[SIGNAL_BINDING_READ]();
  }
  [SIGNAL_BINDING_READ]() {
    const values = new Map();
    let changed = this.values.size === 0;
    for (const signal of this.signals) {
      const value = signal[SIGNAL_BINDING_READ]();
      if (!changed && !Object.is(this.values.get(signal), value)) changed = true;
      values.set(signal, value);
    }
    if (changed) {
      // A value the style check refuses throws here and leaves the last good value in place.
      this.last = this.select(resolve(this.style, values));
      this.values = values;
    }
    return this.last;
  }
  [SIGNAL_BINDING_SUBSCRIBE](notify) {
    const stops = this.signals.map((signal) => signal[SIGNAL_BINDING_SUBSCRIBE](notify));
    return () => {
      for (const stop of stops) stop();
    };
  }
}

const bindings = new WeakMap();

function bind(style, select, key) {
  if (key === undefined) return new StyleBinding(style, select);
  let byKey = bindings.get(style);
  if (byKey === undefined) bindings.set(style, (byKey = new Map()));
  let binding = byKey.get(key);
  if (binding === undefined) byKey.set(key, (binding = new StyleBinding(style, select)));
  return binding;
}

function whole(signal, select) {
  return signal instanceof StyleBinding ? signal : bind(signal, select, 'style');
}

export function installStyleBinder() {
  installBinder(WEB ? { bind, whole, useStyle } : { bind, whole });
}
