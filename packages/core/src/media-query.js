// matchMedia() on the native targets (CSSOM View, section 4.2). The engine that decides `@media` answers every
// query, for this root; nothing here reads a query. Bundled only when the app names matchMedia (bake build,
// __BAKE_MATCH_MEDIA__).
//
// The host says once, after the commit that followed a change of its environment, that answers may differ. The
// runtime passes that on only while a list has a listener (`watchMedia`), so nobody pays for it otherwise.
import { NativeListenerList } from './native-listeners.js';

export const MEDIA_EVENT = '__bakeMedia';

/** Installs `g.matchMedia`. `bn`: the engine, `hostListeners`: the host event listeners (host-runtime.js). */
export function installMatchMedia(g, bn, hostListeners, session) {
  /** The lists that somebody listens to, with the answer they gave last. In the order of their making. */
  const watched = new Map();
  let made = 0;

  class MediaQueryList {
    #listeners = new NativeListenerList(() => this.#watch());
    #order = ++made;
    #onchange = null;
    #handler = (event) => this.#onchange.call(this, event);

    constructor(media) {
      Object.defineProperty(this, 'media', { value: media, enumerable: true });
    }

    get matches() {
      return bn.mediaMatches(this.media);
    }

    get onchange() {
      return this.#onchange;
    }
    set onchange(fn) {
      this.#onchange = typeof fn === 'function' ? fn : null;
      if (this.#onchange) this.addEventListener('change', this.#handler);
      else this.removeEventListener('change', this.#handler);
    }

    addEventListener(type, fn, options) {
      if (type !== 'change') return;
      this.#listeners.add(fn, options, capture(options));
      this.#watch();
    }
    removeEventListener(type, fn, options) {
      if (type === 'change') this.#listeners.remove(fn, capture(options));
    }
    /** The older names of the same two, which the standard keeps. */
    addListener(fn) {
      this.addEventListener('change', fn);
    }
    removeListener(fn) {
      this.removeEventListener('change', fn);
    }

    #watch() {
      const before = watched.size;
      if (!this.#listeners.size) watched.delete(this);
      else if (!watched.has(this)) {
        watched.set(this, { order: this.#order, matches: this.matches, send: (matches) => this.#send(matches) });
      }
      if (!before !== !watched.size) bn.watchMedia(watched.size > 0);
    }

    #send(matches) {
      let stopped = false;
      const event = {
        type: 'change',
        media: this.media,
        matches,
        target: this,
        currentTarget: this,
        bubbles: false,
        cancelable: false,
        defaultPrevented: false,
        eventPhase: 2,
        timeStamp: g.performance?.now?.() ?? 0,
        preventDefault() {},
        stopPropagation() {},
        stopImmediatePropagation() {
          stopped = true;
        },
      };
      // A listener added while dispatching waits for the next change; one removed does not run.
      for (const listener of [...this.#listeners]) {
        if (stopped) break;
        try {
          listener.call(this, event);
        } catch (error) {
          g.console?.error?.(error);
        }
      }
      event.currentTarget = null;
    }
  }

  /** "Evaluate media queries and report changes": all answers first, then the events. */
  function report() {
    const changed = [];
    for (const [list, entry] of watched) {
      const matches = list.matches;
      if (matches === entry.matches) continue;
      entry.matches = matches;
      changed.push(entry);
    }
    changed.sort((a, b) => a.order - b.order);
    for (const entry of changed) entry.send(entry.matches);
  }

  let set = hostListeners.get(MEDIA_EVENT);
  if (!set) hostListeners.set(MEDIA_EVENT, (set = new Set()));
  set.add(report);
  if (session) {
    session.disposeMatchMedia = () => {
      set.delete(report);
      if (watched.size) bn.watchMedia(false);
      watched.clear();
    };
  }

  g.matchMedia = function matchMedia(query) {
    if (!arguments.length) throw new TypeError('matchMedia: 1 argument required, but only 0 present.');
    return new MediaQueryList(bn.mediaText(String(query)));
  };
}

const capture = (options) => (typeof options === 'boolean' ? options : !!options?.capture);
