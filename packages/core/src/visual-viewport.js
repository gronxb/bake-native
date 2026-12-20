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
import {
  BakeEventTarget,
  createTrustedEvent,
  dispatchTrustedEvent,
  getEventHandler,
  installWebEvents,
  setEventHandler,
  setTargetListenerObserver,
} from './web-events.js';

export const VISUAL_VIEWPORT_EVENT = '__bakeVisualViewport';

const INTERNAL = Symbol('bake.visualViewport.internal');
const VIEWPORT_STATE = new WeakMap();

function getViewportState(self) {
  const st = VIEWPORT_STATE.get(self);
  if (!st) {
    throw new TypeError('Illegal invocation');
  }
  if (!st.observed) st.sample();
  return st;
}

function checkEventType(type, what) {
  if (type !== 'resize' && type !== 'scroll') {
    throw new TypeError(
      `visualViewport.${what}('${type}'): native targets have only 'resize' and 'scroll' events on visualViewport`,
    );
  }
}

function finiteNum(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function nonNegNum(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? (v < 0 ? 0 : v) : fallback;
}

function posNum(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback;
}

class BakeVisualViewport extends BakeEventTarget {
  constructor(token, state) {
    if (token !== INTERNAL) {
      throw new TypeError('Illegal constructor');
    }
    super();
    VIEWPORT_STATE.set(this, state);
  }

  get width() {
    return getViewportState(this).width;
  }
  get height() {
    return getViewportState(this).height;
  }
  get offsetLeft() {
    return getViewportState(this).offsetLeft;
  }
  get offsetTop() {
    return getViewportState(this).offsetTop;
  }
  get pageLeft() {
    return getViewportState(this).pageLeft;
  }
  get pageTop() {
    return getViewportState(this).pageTop;
  }
  get scale() {
    return getViewportState(this).scale;
  }
  get onresize() {
    getViewportState(this);
    return getEventHandler(this, 'resize');
  }
  set onresize(fn) {
    getViewportState(this);
    setEventHandler(this, 'resize', fn);
  }
  get onscroll() {
    getViewportState(this);
    return getEventHandler(this, 'scroll');
  }
  set onscroll(fn) {
    getViewportState(this);
    setEventHandler(this, 'scroll', fn);
  }

  addEventListener(type, callback, options = undefined) {
    getViewportState(this);
    if (arguments.length < 2) {
      return super.addEventListener(...arguments);
    }
    const eventType = `${type}`;
    checkEventType(eventType, 'addEventListener');
    return super.addEventListener(eventType, callback, options);
  }

  removeEventListener(type, callback, options = undefined) {
    getViewportState(this);
    if (arguments.length < 2) {
      return super.removeEventListener(...arguments);
    }
    const eventType = `${type}`;
    checkEventType(eventType, 'removeEventListener');
    return super.removeEventListener(eventType, callback, options);
  }
}

Object.defineProperty(BakeVisualViewport, 'name', {
  value: 'VisualViewport',
  writable: false,
  enumerable: false,
  configurable: true,
});
for (const key of Object.getOwnPropertyNames(BakeVisualViewport.prototype)) {
  if (key === 'constructor') continue;
  const desc = Object.getOwnPropertyDescriptor(BakeVisualViewport.prototype, key);
  if (desc && !desc.enumerable) {
    Object.defineProperty(BakeVisualViewport.prototype, key, { ...desc, enumerable: true });
  }
}
Object.defineProperty(BakeVisualViewport.prototype, Symbol.toStringTag, {
  value: 'VisualViewport',
  writable: false,
  enumerable: false,
  configurable: true,
});

/** Installs non-enumerable `g.visualViewport`; `hostListeners`: host event map (host-runtime.js). */
export function installVisualViewport(g, hostListeners, { force = false } = {}) {
  installWebEvents(g);
  if (!force && typeof g.visualViewport !== 'undefined') {
    return g.visualViewport;
  }

  // When force-reinstalling over a previous BakeVisualViewport, detach its host listener first.
  const prevState = g.visualViewport ? VIEWPORT_STATE.get(g.visualViewport) : undefined;
  if (prevState && prevState.hostListeners && prevState.update) {
    g.__bn?.observeKeyboard?.(4, false);
    prevState.hostListeners.get(VISUAL_VIEWPORT_EVENT)?.delete(prevState.update);
  }

  const vp = g.__bnViewport;
  const state = {
    width: nonNegNum(Number(vp?.width), 0),
    height: nonNegNum(Number(vp?.height), 0),
    offsetLeft: 0,
    offsetTop: 0,
    pageLeft: 0,
    pageTop: 0,
    scale: 1,
    hostListeners,
    update: null,
  };

  const vv = new BakeVisualViewport(INTERNAL, state);

  const fire = (type) => {
    const event = createTrustedEvent(type);
    if (g !== globalThis && typeof g.performance?.now === 'function') {
      Object.defineProperty(event, 'timeStamp', {
        value: g.performance.now(),
        enumerable: true,
        configurable: true,
      });
    }
    dispatchTrustedEvent(vv, event);
  };

  const update = (payload, silent = false) => {
    payload ??= g.__bn?.visualViewportState?.();
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
    const w = nonNegNum(payload.width, state.width);
    const h = nonNegNum(payload.height, state.height);
    const ol = finiteNum(payload.offsetLeft, state.offsetLeft);
    const ot = finiteNum(payload.offsetTop, state.offsetTop);
    const pl = finiteNum(payload.pageLeft, state.pageLeft);
    const pt = finiteNum(payload.pageTop, state.pageTop);
    const sc = posNum(payload.scale, state.scale);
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
    if (silent) return;
    if (resized) fire('resize');
    if (scrolled) fire('scroll');
  };
  state.update = update;
  state.sample = () => update(null, true);
  const observed = new Set();
  setTargetListenerObserver(vv, (type, count) => {
    if (count) observed.add(type);
    else observed.delete(type);
    state.observed = observed.size > 0;
    g.__bn?.observeKeyboard?.(4, state.observed);
  });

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
