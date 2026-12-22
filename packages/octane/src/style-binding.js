// Signals in the `style` of a built-in view. The same rule holds on all five targets:
//
//   form                                  what the view does
//   style={style$}                        shows the first value, then writes what each change changed
//   style={{ opacity: opacity$ }}         the same, for one property (also `--name` and RN names)
//   style={[base, style$, { opacity$ }]}  the same; later entries win, `base` is never lost
//   null in a signal                      the step, the property or the whole signal counts as not set
//   transform: [{ scale: s$ }]            the same, for one step; also transform().scale(s$) and
//                                         shadowOffset: { width: w$ }
//   width: `${w$}px`                     not supported: the text has no signal left in it. It throws
//                                         with the name of the property, in release builds too
//   ui/*, swift-ui/*, the keyboard        not supported: the types refuse it and it throws, in
//   toolbar and aware scroll view         release builds too
//
// No update renders the component. Native resolves one signal per property by itself, so only the
// forms below need a StyleBinding: one handle that reads every signal in the style, resolves the
// value, and notifies when one of them changes. A style without a signal never gets here.
import './style-binder-default.js';
import { SIGNAL_BINDING_READ } from 'octane/signals';
import { binder, hasSignal, isSignal, SIGNALS } from './signal-in-style.js';

export { hasPart, hasSignal, isSignal, refuseText, SIGNALS } from './signal-in-style.js';

/**
 * A signal of `select(style)`. With a `key` that names what `select` does, every render of the same
 * style object gets the same binding, so nothing subscribes again.
 */
export const bindStyle = (style, select, key) => binder().bind(style, select, key);

const itself = (value) => value;

/** A signal of the value of one property, which holds signals in its parts. */
export const bindPart = (value) => binder().bind(value, itself, 'part');

/** The binding of a style that is one signal. */
export const bindWhole = (signal, select) => binder().whole(signal, select);

/** `fn(style)`, now or each time a signal in it changes. `key`: see `bindStyle`. */
export function mapStyle(style, fn, key) {
  return SIGNALS && isSignal(style) ? bindStyle(style, fn, key) : fn(style);
}

/** As `mapStyle`, for an `fn` that calculates with a property and so needs its value. */
export function mapStyleValues(style, fn, key) {
  return SIGNALS && hasSignal(style) ? bindStyle(style, fn, key) : fn(style);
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
