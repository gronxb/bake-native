// Element handles of native targets (refs, event targets): synchronous reads of the core's layout
// and focus on the JS thread through __bakeElement (element.rs in the runtime). Batches JS sent in
// the same entry are applied and laid out first, as the web's forced layout. Errors carry a code
// (E_NO_LAYOUT for a read before the first commit, E_UNSUPPORTED for what native targets do not
// have). addEventListener works from the first render's mount effects: the runtime queues it.
//
// host-runtime.js installs this only in bundles that name an element API (`bake build`:
// __BAKE_ELEMENT_API__, fail-closed.ts usesElementApi): the rest pay nothing for it.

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
    for (const fn of [...set]) {
      if (event.__immediate) break;
      if (typeof fn === 'function') fn.call(event.currentTarget, event);
      else fn.handleEvent(event);
    }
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
      let byKey = refListeners.get(this.id);
      let set = byKey?.get(key);
      if (!set) {
        // The core checks the event name (E_UNSUPPORTED for one it does not deliver) before the
        // table takes anything. Before the first commit (a mount effect of the first render) it
        // queues the registration behind the batch that creates the element.
        elementCall(6, this.id, key, 1);
        if (!byKey) refListeners.set(this.id, (byKey = new Map()));
        byKey.set(key, (set = new Set()));
      }
      if (options?.once) {
        const self = this;
        const once = function (event) {
          self.removeEventListener(type, once, options);
          return typeof fn === 'function' ? fn.call(this, event) : fn.handleEvent(event);
        };
        once.__bakeOnceOf = fn;
        set.add(once);
      } else {
        set.add(fn);
      }
    },
    removeEventListener(type, fn, options) {
      const capture = typeof options === 'boolean' ? options : !!options?.capture;
      const key = String(type).toLowerCase() + (capture ? 'capture' : '');
      const byKey = refListeners.get(this.id);
      const set = byKey?.get(key);
      if (!set) return;
      if (!set.delete(fn))
        for (const f of set)
          if (f.__bakeOnceOf === fn) {
            set.delete(f);
            break;
          }
      if (set.size === 0) {
        byKey.delete(key);
        if (byKey.size === 0) refListeners.delete(this.id);
        try {
          elementCall(6, this.id, key, 0);
        } catch {}
      }
    },
    get ownerDocument() {
      return nativeDocument;
    },
  };
  // The subset of `document` native targets have (`bake build` rewrites document.activeElement).
  const nativeDocument = {
    get activeElement() {
      const id = elementCall(3, 0);
      return id == null ? null : element(id);
    },
  };
  global.__bakeActiveElement = () => nativeDocument.activeElement;
  // getComputedStyle(element): a live view (each read asks the core). Properties outside the
  // supported list throw (fail-closed); getPropertyValue takes kebab-case names, and custom
  // properties (`--name`, case-sensitive, with env() substituted) as written.
  const camel = (name) => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  global.getComputedStyle = function getComputedStyle(el) {
    if (el != null && (el.tagName === 'HTML' || el.tagName === 'BODY') && typeof el.id !== 'number') {
      throw new TypeError(
        `getComputedStyle(document.${el.tagName === 'HTML' ? 'documentElement' : 'body'}) is not supported on native targets: pass an element from a ref (custom properties set on :root inherit to it)`,
      );
    }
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

  return { proto: elementProto, refListeners, runRefListeners };
}
