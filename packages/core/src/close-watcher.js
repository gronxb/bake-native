// The HTML Standard's CloseWatcher on native targets ("close requests and close watchers", as
// Chromium implements it: Android's back is a close request). The core keeps the root's
// close-request stack (bake_document::close_watch): auto popovers, aria-modal dialogs of the page and
// these watchers, newest on top. `new CloseWatcher()` posts `closeWatcher {id, op: "add"}`; a
// close request for it comes back as `__bakeDispatch(-1, {type: "closerequest", id})`.
//
// Not as in Chromium: an app is not an untrusted page, so watchers created without a user
// activation are not grouped together, and `cancel` is always cancelable (an app may keep the
// screen on back, as React Native's BackHandler can).

/**
 * Installs `CloseWatcher` on `global`. `post(channel, json)` reaches the core (null: no core,
 * as while baking: watchers then do nothing). Returns the close request handler for watcher id.
 */
export function installCloseWatcher(global, post, signalSession = null) {
  const watchers = new Map();
  let nextId = 1;
  const S = Symbol('closeWatcher');

  function fire(watcher, type, cancelable) {
    const s = watcher[S];
    let prevented = false;
    const event = {
      type,
      bubbles: false,
      cancelable,
      target: watcher,
      currentTarget: watcher,
      eventPhase: 2,
      isTrusted: true,
      get defaultPrevented() {
        return prevented;
      },
      preventDefault() {
        if (cancelable) prevented = true;
      },
      stopPropagation() {},
      stopImmediatePropagation() {
        event.__immediate = true;
      },
    };
    const handler = s.handlers[type];
    const listeners = [...s.listeners].filter((l) => l.type === type);
    if (typeof handler === 'function') handler.call(watcher, event);
    for (const l of listeners) {
      if (event.__immediate) break;
      if (!s.listeners.has(l)) continue;
      if (l.once) s.listeners.delete(l);
      l.fn.call(watcher, event);
    }
    return !prevented;
  }

  class CloseWatcher {
    constructor(options) {
      const signal = options?.signal;
      this[S] = {
        id: 0,
        active: false,
        cancelling: false,
        entry: null,
        handlers: { cancel: null, close: null },
        listeners: new Set(),
      };
      if (signal?.aborted) return;
      const s = this[S];
      s.id = nextId++;
      s.active = true;
      watchers.set(s.id, this);
      if (signalSession && typeof signalSession.pushCloseEntry === 'function') {
        s.entry = {
          kind: 'watcher',
          id: s.id,
          isActive: () => s.active,
          onRequestClose: () => {
            if (!s.active) return false;
            this.requestClose();
            return true;
          },
        };
        signalSession.pushCloseEntry(s.entry);
      }
      post?.('closeWatcher', JSON.stringify({ id: s.id, op: 'add' }));
      if (signal) {
        const abort = () => this.destroy();
        if (typeof signal.addEventListener === 'function') signal.addEventListener('abort', abort, { once: true });
      }
    }

    get oncancel() {
      return this[S].handlers.cancel;
    }
    set oncancel(fn) {
      this[S].handlers.cancel = typeof fn === 'function' ? fn : null;
    }
    get onclose() {
      return this[S].handlers.close;
    }
    set onclose(fn) {
      this[S].handlers.close = typeof fn === 'function' ? fn : null;
    }

    /** As a close request (Android's back) would: `cancel` (cancelable), then `close`. */
    requestClose() {
      const s = this[S];
      if (!s.active || s.cancelling) return;
      s.cancelling = true;
      let go;
      try {
        go = fire(this, 'cancel', true);
      } finally {
        s.cancelling = false;
      }
      if (go) this.close();
    }

    /** Closes without `cancel`: destroys the watcher, then fires `close`. */
    close() {
      if (!this[S].active) return;
      this.destroy();
      fire(this, 'close', false);
    }

    /** Takes the watcher off the stack without events. */
    destroy() {
      const s = this[S];
      if (!s.active) return;
      s.active = false;
      watchers.delete(s.id);
      if (s.entry && signalSession && typeof signalSession.removeCloseEntry === 'function') {
        signalSession.removeCloseEntry(s.entry);
        s.entry = null;
      }
      post?.('closeWatcher', JSON.stringify({ id: s.id, op: 'remove' }));
    }

    addEventListener(type, fn, options) {
      if (typeof fn !== 'function' || (type !== 'cancel' && type !== 'close')) return;
      const once = typeof options === 'object' && options !== null && !!options.once;
      for (const l of this[S].listeners) if (l.type === type && l.fn === fn) return;
      const l = { type, fn, once };
      this[S].listeners.add(l);
      const signal = typeof options === 'object' && options !== null ? options.signal : null;
      if (signal?.aborted) this[S].listeners.delete(l);
      else if (signal && typeof signal.addEventListener === 'function')
        signal.addEventListener('abort', () => this[S].listeners.delete(l), { once: true });
    }

    removeEventListener(type, fn) {
      for (const l of this[S].listeners) if (l.type === type && l.fn === fn) this[S].listeners.delete(l);
    }
  }

  Object.defineProperty(global, 'CloseWatcher', {
    value: CloseWatcher,
    writable: true,
    configurable: true,
    enumerable: false,
  });

  return (id) => {
    let watcher;
    if (id == null || id === 0) {
      // Signal Engine / host close request without a specific watcher id: route to the top-most
      // (newest) active CloseWatcher on the stack.
      for (const w of watchers.values()) watcher = w;
    } else {
      watcher = watchers.get(id);
    }
    if (!watcher) {
      // Destroyed in JS while the request was on its way: the core forgets it.
      if (id != null && id !== 0) post?.('closeWatcher', JSON.stringify({ id, op: 'remove' }));
      return false;
    }
    watcher.requestClose();
    return true;
  };
}
