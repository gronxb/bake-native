// Signals in the `style` of a built-in view. The same rule holds on all five targets:
//
//   form                                  what the view does
//   style={style$}                        shows the first value, then writes what each change changed
//   style={{ opacity: opacity$ }}         the same, for one property (also `--name` and RN names)
//   style={[base, style$, { opacity$ }]}  the same; later entries win, `base` is never lost
//   null in a signal                      the property (or the whole signal) counts as not set
//   transform: [{ scale: s$ }]            not supported: a signal gives a whole property, never a part of
//                                         its value. It throws with the name of the property
//   ui/*, swift-ui/*, the keyboard        not supported: the types refuse it and it throws, in
//   toolbar and aware scroll view         release builds too
//
// No update renders the component. Native resolves one signal per property by itself, so only the
// forms below need a StyleBinding: one handle that reads every signal in the style, resolves the
// value, and notifies when one of them changes. A style without a signal never gets here.
import { SIGNAL_BINDING_READ, SIGNAL_BINDING_SUBSCRIBE, SIGNAL_HANDLE } from 'octane/signals';

export const isSignal = (value) => value !== null && typeof value === 'object' && value[SIGNAL_HANDLE] === true;

/** Whether a value has a signal in its parts, or in the parts of each step of a transform. */
function partHasSignal(value, depth = 0) {
  if (value === null || typeof value !== 'object' || depth > 2) return false;
  if (value[SIGNAL_HANDLE] === true) return true;
  for (const key in value) if (partHasSignal(value[key], depth + 1)) return true;
  return false;
}

/** Whether `style` is or holds a signal. */
export function hasSignal(style) {
  if (style === null || typeof style !== 'object') return false;
  if (Array.isArray(style)) return style.some(hasSignal);
  return partHasSignal(style);
}

/** Throws for a signal inside the value of property `name`. */
export function refuseNested(value, name) {
  if (value !== null && typeof value === 'object' && !isSignal(value) && partHasSignal(value)) {
    throw new Error(`Style "${name}" has a signal inside its value. Use one signal for the whole value of "${name}".`);
  }
}

function collect(style, signals) {
  if (style === null || typeof style !== 'object') return;
  if (isSignal(style)) signals.add(style);
  else if (Array.isArray(style)) for (const item of style) collect(item, signals);
  else {
    for (const key in style) {
      if (isSignal(style[key])) signals.add(style[key]);
      else refuseNested(style[key], key);
    }
  }
}

function resolve(style, values) {
  if (style === null || typeof style !== 'object') return style;
  if (isSignal(style)) return values.get(style);
  if (Array.isArray(style)) return style.map((item) => resolve(item, values));
  if (!hasSignal(style)) return style;
  const out = {};
  for (const key in style) out[key] = resolve(style[key], values);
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

/**
 * A signal of `select(style)`. With a `key` that names what `select` does, every render of the same
 * style object gets the same binding, so nothing subscribes again.
 */
export function bindStyle(style, select, key) {
  if (key === undefined) return new StyleBinding(style, select);
  let byKey = bindings.get(style);
  if (byKey === undefined) bindings.set(style, (byKey = new Map()));
  let binding = byKey.get(key);
  if (binding === undefined) byKey.set(key, (binding = new StyleBinding(style, select)));
  return binding;
}

/** The binding of a style that is one signal. */
export function bindWhole(signal, select) {
  return signal instanceof StyleBinding ? signal : bindStyle(signal, select, 'style');
}

/** `fn(style)`, now or each time a signal in it changes. `key`: see `bindStyle`. */
export function mapStyle(style, fn, key) {
  return isSignal(style) ? bindStyle(style, fn, key) : fn(style);
}

/** As `mapStyle`, for an `fn` that calculates with a property and so needs its value. */
export function mapStyleValues(style, fn, key) {
  return hasSignal(style) ? bindStyle(style, fn, key) : fn(style);
}

/** The style as it is now. */
export function currentStyle(style) {
  return isSignal(style) ? style[SIGNAL_BINDING_READ]() : style;
}

/** Throws for a component whose style cannot hold a signal. */
export function plainStyle(style, component) {
  if (hasSignal(style)) {
    throw new Error(
      `<${component}> does not support a signal in style. Pass its value (style={style$.get()}), or put the signal on a <View> around it.`,
    );
  }
  return style;
}
