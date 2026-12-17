// `visualViewport` on the native targets: the visible viewport rect and scale, driven by the host
// event `__bakeVisualViewport` (e.g. shrinking `height` when the on-screen keyboard opens).
//
// Initial state is seeded deterministically from `g.__bnViewport` (width, height) with scale = 1
// and zero offsets (never `g.__bnViewport.scale`, which is devicePixelRatio), so a baked first
// screen and the device's first render agree.
//
// Bundled only when the app names `visualViewport` (bake build, __BAKE_VISUAL_VIEWPORT__); the
// bundle's manifest then requires the runtime global `visual-viewport` (compat.ts). Event types
// other than `'resize'` and `'scroll'` are a build error when written as a literal
// (fail-closed.ts, visual-viewport-event) and a TypeError here otherwise.

export const VISUAL_VIEWPORT_EVENT = '__bakeVisualViewport';

/** Installs non-enumerable `g.visualViewport`; `hostListeners`: host event map (host-runtime.js). */
export function installVisualViewport(g, hostListeners) {
  const vp = g.__bnViewport;
  const state = {
    width: Number(vp?.width) || 0,
    height: Number(vp?.height) || 0,
    offsetLeft: 0,
    offsetTop: 0,
    pageLeft: 0,
    pageTop: 0,
    scale: 1,
  };
  const handlers = { resize: null, scroll: null };
  // { fn, capture, once } in the order added, as the DOM keeps them.
  const listeners = { resize: [], scroll: [] };

  const capture = (options) => (typeof options === 'boolean' ? options : !!options?.capture);
  const check = (type, what) => {
    if (type !== 'resize' && type !== 'scroll') {
      throw new TypeError(
        `visualViewport.${what}('${type}'): native targets have only 'resize' and 'scroll' events on visualViewport`,
      );
    }
  };

  const vv = {
    get width() {
      return state.width;
    },
    get height() {
      return state.height;
    },
    get offsetLeft() {
      return state.offsetLeft;
    },
    get offsetTop() {
      return state.offsetTop;
    },
    get pageLeft() {
      return state.pageLeft;
    },
    get pageTop() {
      return state.pageTop;
    },
    get scale() {
      return state.scale;
    },
    get onresize() {
      return handlers.resize;
    },
    set onresize(fn) {
      handlers.resize = typeof fn === 'function' ? fn : null;
    },
    get onscroll() {
      return handlers.scroll;
    },
    set onscroll(fn) {
      handlers.scroll = typeof fn === 'function' ? fn : null;
    },
    addEventListener(type, listener, options) {
      check(type, 'addEventListener');
      if (listener == null) return;
      const signal = typeof options === 'object' && options !== null ? options.signal : null;
      if (signal?.aborted) return;
      const c = capture(options);
      const list = listeners[type];
      if (list.some((l) => l.fn === listener && l.capture === c)) return;
      const entry = { fn: listener, capture: c, once: typeof options === 'object' && !!options?.once };
      list.push(entry);
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener(
          'abort',
          () => {
            listeners[type] = listeners[type].filter((x) => x !== entry);
          },
          { once: true },
        );
      }
    },
    removeEventListener(type, listener, options) {
      check(type, 'removeEventListener');
      const c = capture(options);
      listeners[type] = listeners[type].filter((l) => !(l.fn === listener && l.capture === c));
    },
  };

  const fire = (type) => {
    let stopped = false;
    const event = {
      type,
      target: vv,
      currentTarget: vv,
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
    const attr = handlers[type];
    if (typeof attr === 'function') {
      try {
        attr.call(vv, event);
      } catch (e) {
        g.console?.error?.(e);
      }
    }
    // A listener added while dispatching waits for the next change; one removed does not run.
    for (const l of [...listeners[type]]) {
      if (stopped) break;
      if (!listeners[type].includes(l)) continue;
      if (l.once) listeners[type] = listeners[type].filter((x) => x !== l);
      try {
        if (typeof l.fn === 'function') l.fn.call(vv, event);
        else l.fn.handleEvent(event);
      } catch (e) {
        g.console?.error?.(e);
      }
    }
    event.currentTarget = null;
  };

  const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const update = (payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
    const w = num(payload.width, state.width);
    const h = num(payload.height, state.height);
    const ol = num(payload.offsetLeft, state.offsetLeft);
    const ot = num(payload.offsetTop, state.offsetTop);
    const pl = num(payload.pageLeft, state.pageLeft);
    const pt = num(payload.pageTop, state.pageTop);
    const sc = num(payload.scale, state.scale);
    const resized = w !== state.width || h !== state.height || sc !== state.scale;
    const scrolled = ol !== state.offsetLeft || ot !== state.offsetTop || pl !== state.pageLeft || pt !== state.pageTop;
    if (!resized && !scrolled) return;
    state.width = w;
    state.height = h;
    state.offsetLeft = ol;
    state.offsetTop = ot;
    state.pageLeft = pl;
    state.pageTop = pt;
    state.scale = sc;
    if (resized) fire('resize');
    if (scrolled) fire('scroll');
  };

  let set = hostListeners.get(VISUAL_VIEWPORT_EVENT);
  if (!set) hostListeners.set(VISUAL_VIEWPORT_EVENT, (set = new Set()));
  set.add(update);
  Object.defineProperty(g, 'visualViewport', {
    value: vv,
    writable: true,
    configurable: true,
    enumerable: false,
  });
  return vv;
}
