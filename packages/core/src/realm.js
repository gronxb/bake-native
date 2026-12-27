// What an event target, a signal or an observer needs of the global object it was made for. They keep these functions
// and never the object: `bake build` follows the global object to see which globals an app uses, and once an object
// holds it, nobody can say what is read from it. The build would then keep every optional global.
import { DOMExceptionPolyfill } from './dom-exception.js';

/** The functions look at `g` when they are called: an app may replace its timers, and `DOMException` comes later. */
export function realmOf(g) {
  return {
    exception(message, name) {
      const { DOMException } = typeof g.DOMException === 'function' ? g : globalThis;
      return new (typeof DOMException === 'function' ? DOMException : DOMExceptionPolyfill)(message, name);
    },
    setTimeout: (fn, ms) => (typeof g.setTimeout === 'function' ? g : globalThis).setTimeout(fn, ms),
    clearTimeout(handle) {
      const timers = typeof g.clearTimeout === 'function' ? g : globalThis;
      if (typeof timers.clearTimeout === 'function') timers.clearTimeout(handle);
      else if (typeof handle.unref === 'function') handle.unref();
    },
  };
}

/** Of the app's own global object. */
export const REALM = realmOf(globalThis);
