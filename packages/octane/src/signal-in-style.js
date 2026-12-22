// Whether a style has a signal, and the place of what binds it. Every app has this module. The binder
// (style-binder.js) comes with `octane/signals`: a release build leaves it out of an app that never
// imports that (compiler/signal-styles.ts), and every other build has it always.
import { SIGNAL_HANDLE } from 'octane/signals';

let installed = null;
// Without a binder no module can make a signal. Nothing sets this then, so the minifier takes it as
// a constant, and code behind `SIGNALS &&` costs nothing.
export let SIGNALS = false;

export function installBinder(value) {
  installed = value;
  SIGNALS = true;
}

export const binder = () => installed;

export const isSignal = (value) =>
  SIGNALS && value !== null && typeof value === 'object' && value[SIGNAL_HANDLE] === true;

/** How deep a style can hold a signal: the style, its value, a step of a transform, the part of the step. */
export const DEPTH = 3;

function partHasSignal(value, depth = 0) {
  if (value === null || typeof value !== 'object' || depth > DEPTH) return false;
  if (value[SIGNAL_HANDLE] === true) return true;
  for (const key in value) if (partHasSignal(value[key], depth + 1)) return true;
  return false;
}

/** Whether `style` is or holds a signal. */
export function hasSignal(style) {
  if (!SIGNALS || style === null || typeof style !== 'object') return false;
  if (Array.isArray(style)) return style.some(hasSignal);
  return partHasSignal(style);
}

/** Whether the value of a property holds a signal in one of its parts: a step of a transform, or an offset. */
export const hasPart = (value) => SIGNALS && !isSignal(value) && partHasSignal(value, 1);

/** Throws for the text a signal gives in a template string: no target can draw it. */
export function refuseText(value, name) {
  if (value.includes('[object ')) {
    throw new Error(
      `Style "${name}" has a signal inside a text. Use a derived signal of the whole text, or a transform with the signal in one of its steps.`,
    );
  }
}
