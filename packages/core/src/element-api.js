// Element handles of native targets (refs, event targets): synchronous reads of the core's layout
// and focus on the JS thread through __bakeElement (element.rs in the runtime). Batches JS sent in
// the same entry are applied and laid out first, as the web's forced layout. Errors carry a code
// (E_NO_LAYOUT for a read before the first commit, E_UNSUPPORTED for what native targets do not
// have). addEventListener works from the first render's mount effects: the runtime queues it.
//
// host-runtime.js installs this only in bundles that name an element API (`bake build`:
// __BAKE_ELEMENT_API__, fail-closed.ts usesElementApi): the rest pay nothing for it.

import { NativeListenerList } from './native-listeners.js';
import { createEventErrors } from './signal/event-phases.js';

/** Installs getComputedStyle and document.activeElement's backing on `global`; `element(id)` is
 *  the runtime's handle cache. Returns the handles' prototype and the addEventListener table. */
export function installElementApi(global, element) {
  const elementOp = global.__bakeElement;
  function elementCall(op, id, a, b) {
    if (typeof elementOp !== 'function') {
      const err = new Error(
        'element APIs are not available in this runtime (a host whose core predates them, or the snapshot bake)',
      );
      err.code = 'E_UNAVAILABLE';
      throw err;
    }
    try {
      return elementOp(op, id, a, b);
    } catch (e) {
      const message = String(e?.message ?? e);
      const m = /^(E_[A-Z_]+): ([\s\S]*)$/.exec(message);
      if (!m) throw e;
      const err = new Error(m[2]);
      err.code = m[1];
      throw err;
    }
  }
  function rectOf(g, i) {
    const x = g[i],
      y = g[i + 1],
      width = g[i + 2],
      height = g[i + 3];
    return {
      x,
      y,
      width,
      height,
      top: y,
      left: x,
      right: x + width,
      bottom: y + height,
      toJSON() {
        return { x, y, width, height, top: y, left: x, right: x + width, bottom: y + height };
      },
    };
  }
  // Listeners added with addEventListener: id -> key ('click' / 'clickcapture') -> functions.
  const refListeners = new Map();
  function runRefListeners(id, key, event) {
    const set = refListeners.get(id)?.get(key);
    if (!set) return;
    // The next listener runs also after one that throws. The first error leaves at the end.
    let errors = null;
    for (const fn of [...set]) {
      if (event.__immediate) break;
      try {
        fn.call(event.currentTarget, event);
      } catch (error) {
        errors ??= createEventErrors();
        errors.add(error);
      }
    }
    errors?.end();
  }
  function destroyRefListeners(id) {
    const byKey = refListeners.get(id);
    if (!byKey) return;
    for (const list of byKey.values()) list.clear();
    refListeners.delete(id);
  }
  // CSSOM View: offset*, client* and scrollWidth / scrollHeight are integers (`long`, rounded), as
  // the web reports them; getBoundingClientRect and scrollLeft / scrollTop keep the layout's
  // fractions (on a 2.625x screen a 218px box can lay out at 217.9 CSS px).
  const elementProto = {
    getBoundingClientRect() {
      return rectOf(elementCall(0, this.id), 0);
    },
    getClientRects() {
      const r = rectOf(elementCall(0, this.id), 0);
      return r.width || r.height ? [r] : [];
    },
    get offsetLeft() {
      return Math.round(elementCall(0, this.id)[4]);
    },
    get offsetTop() {
      return Math.round(elementCall(0, this.id)[5]);
    },
    get offsetWidth() {
      return Math.round(elementCall(0, this.id)[6]);
    },
    get offsetHeight() {
      return Math.round(elementCall(0, this.id)[7]);
    },
    get offsetParent() {
      const p = elementCall(0, this.id)[16];
      return Number.isNaN(p) ? null : element(p);
    },
    get clientLeft() {
      return Math.round(elementCall(0, this.id)[8]);
    },
    get clientTop() {
      return Math.round(elementCall(0, this.id)[9]);
    },
    get clientWidth() {
      return Math.round(elementCall(0, this.id)[10]);
    },
    get clientHeight() {
      return Math.round(elementCall(0, this.id)[11]);
    },
    get scrollLeft() {
      return elementCall(0, this.id)[12];
    },
    get scrollTop() {
      return elementCall(0, this.id)[13];
    },
    get scrollWidth() {
      return Math.round(elementCall(0, this.id)[14]);
    },
    get scrollHeight() {
      return Math.round(elementCall(0, this.id)[15]);
    },
    focus() {
      elementCall(1, this.id);
    },
    blur() {
      elementCall(2, this.id);
    },
    contains(other) {
      return other != null && typeof other.id === 'number' && elementCall(4, this.id, other.id);
    },
    addEventListener(type, fn, options) {
      if (fn == null) return;
      const capture = typeof options === 'boolean' ? options : !!options?.capture;
      const key = String(type).toLowerCase() + (capture ? 'capture' : '');
      // An option getter can abort the last listener and remove its list.
      const registration = { once: options?.once, signal: options?.signal };
      const id = this.id;
      const byKey = refListeners.get(id) ?? new Map();
      const existing = byKey.get(key);
      if (existing) {
        existing.add(fn, registration);
        return;
      }
      const list = new NativeListenerList(() => {
        byKey.delete(key);
        if (byKey.size === 0) refListeners.delete(id);
        try {
          elementCall(6, id, key, 0);
        } catch {}
      });
      if (!list.add(fn, registration)) return;
      try {
        // The host validates the event name and queues pre-commit registrations.
        elementCall(6, id, key, 1);
      } catch (error) {
        list.clear();
        throw error;
      }
      byKey.set(key, list);
      refListeners.set(id, byKey);
    },
    removeEventListener(type, fn, options) {
      const capture = typeof options === 'boolean' ? options : !!options?.capture;
      const key = String(type).toLowerCase() + (capture ? 'capture' : '');
      refListeners.get(this.id)?.get(key)?.remove(fn);
    },
    get ownerDocument() {
      return nativeDocument;
    },
  };
  const pageElementError = (prop) =>
    new TypeError(
      `document.${prop} is not supported on native targets: there are no global html/body elements because several roots can share one app. Put the class or CSS variable on the app's top <View>/<view>, and use the Appearance API for light and dark mode.`,
    );
  // The subset of `document` native targets have (`bake build` rewrites document.activeElement).
  const nativeDocument = {
    get activeElement() {
      const id = elementCall(3, 0);
      return id == null ? null : element(id);
    },
    get documentElement() {
      throw pageElementError('documentElement');
    },
    set documentElement(_) {
      throw pageElementError('documentElement');
    },
    get body() {
      throw pageElementError('body');
    },
    set body(_) {
      throw pageElementError('body');
    },
  };
  global.__bakeActiveElement = () => nativeDocument.activeElement;
  // getComputedStyle(element): a live view (each read asks the core). A property
  // outside the supported list is a build error where its name is written in the code and it is read from the
  // call or from a `const` that holds its result. Nothing checks it here: it reads as an empty string or as a
  // value. getPropertyValue takes kebab-case names, and custom properties (`--name`, case-sensitive, with env()
  // substituted) as written.
  const camel = (name) => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  global.getComputedStyle = function getComputedStyle(el) {
    if (el == null || typeof el.id !== 'number')
      throw new TypeError('getComputedStyle: the argument is not an element');
    const id = el.id;
    const read = (name) => elementCall(5, id, name);
    return new Proxy(
      {
        getPropertyValue: (name) => {
          const n = String(name);
          return read(n.startsWith('--') ? n : camel(n));
        },
      },
      {
        get(target, key) {
          if (typeof key !== 'string' || key in target) return target[key];
          // As on the web, custom properties are read only through getPropertyValue.
          if (key.startsWith('--')) return undefined;
          return read(key);
        },
      },
    );
  };

  return { proto: elementProto, refListeners, runRefListeners, destroyRefListeners };
}
