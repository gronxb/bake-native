// Signals in the `style` of a built-in view. The same rule holds on all five targets:
//
//   form                                  what the view does
//   style={style$}                        shows the first value, then writes what each change changed
//   style={{ opacity: opacity$ }}         the same, for one property (also `--name` and RN names)
//   style={[base, style$, { opacity$ }]}  the same; later entries win, `base` is never lost
//   null in a signal                      the property (or the whole signal) counts as not set
//   ui/*, swift-ui/*, the keyboard        not supported: the types refuse it and it throws, in
//   toolbar and aware scroll view         release builds too
//
// No update renders the component. Native resolves one signal per property by itself, so only the
// forms below need a StyleBinding: one handle that reads every signal in the style, resolves the
// value, and notifies when one of them changes. A style without a signal never gets here.
import { SIGNAL_BINDING_READ, SIGNAL_BINDING_SUBSCRIBE, SIGNAL_HANDLE } from 'octane/signals';

export const isSignal = (value) => value !== null && typeof value === 'object' && value[SIGNAL_HANDLE] === true;

/** Whether `style` is or holds a signal. */
export function hasSignal(style) {
  if (style === null || typeof style !== 'object') return false;
  if (style[SIGNAL_HANDLE] === true) return true;
  for (const key in style) {
    const value = style[key];
    if (value !== null && typeof value === 'object' && hasSignal(value)) return true;
  }
  return false;
}

function collect(style, signals) {
  if (style === null || typeof style !== 'object') return;
  if (isSignal(style)) signals.add(style);
  else for (const key in style) collect(style[key], signals);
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

const whole = new WeakMap();

/** A signal of `select(style)`. */
export function bindStyle(style, select) {
  return new StyleBinding(style, select);
}

/** The binding of a style that is one signal: the same one on every render. */
export function bindWhole(signal, select) {
  if (signal instanceof StyleBinding) return signal;
  let binding = whole.get(signal);
  if (binding === undefined) whole.set(signal, (binding = new StyleBinding(signal, select)));
  return binding;
}

/** `fn(style)`, now or each time a signal in it changes. */
export function mapStyle(style, fn) {
  return isSignal(style) ? new StyleBinding(style, fn) : fn(style);
}

/** As `mapStyle`, for an `fn` that calculates with a property and so needs its value. */
export function mapStyleValues(style, fn) {
  return hasSignal(style) ? new StyleBinding(style, fn) : fn(style);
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
