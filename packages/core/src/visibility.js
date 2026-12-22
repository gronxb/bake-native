// Page Visibility on the native targets: `document.visibilityState`, `document.hidden` and the
// `visibilitychange` event, driven by the host. Each host sends the internal host event
// `__bakeVisibility` ("visible" / "hidden") when the app goes to the background or comes back (iOS:
// UIApplication, macOS: window occlusion, Android: the view's window visibility, Windows:
// minimize), as the web does for a tab.
//
// The first render always sees "visible": host events reach JS only after the first commit (the
// runtime replays what came earlier), so a baked first screen and the device's first render agree.
//
// `bake build` rewrites `document.visibilityState`, `document.hidden`,
// `document.addEventListener` and `document.removeEventListener` to `globalThis.__bakeDocument`
// and bundles this file only when the app names one. Other document events fail at
// build time for literal names and at registration for dynamic names.
import { NativeListenerList } from './native-listeners.js';

export const VISIBILITY_EVENT = '__bakeVisibility';
/** The event types the native document dispatches. */
export const DOCUMENT_EVENTS = ['visibilitychange'];

/** Installs `g.__bakeDocument`; `hostListeners`: the host event listeners (host-runtime.js). */
export function installVisibility(g, hostListeners, session) {
  let state = 'visible';
  const listeners = new NativeListenerList();
  const capture = (options) => (typeof options === 'boolean' ? options : !!options?.capture);
  const check = (type, what) => {
    if (!DOCUMENT_EVENTS.includes(type)) {
      throw new TypeError(
        `document.${what}('${type}'): native document supports only 'visibilitychange'. Use onPressOutside for outside taps and onRequestClose for Back or Escape.`,
      );
    }
  };

  const pageElementError = (prop) =>
    new TypeError(
      `document.${prop} is not supported on native targets: there are no global html/body elements because several roots can share one app. Put the class or CSS variable on the app's top <View>/<view>, and use the Appearance API for light and dark mode.`,
    );

  const doc = {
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
    get visibilityState() {
      return state;
    },
    get hidden() {
      return state === 'hidden';
    },
    addEventListener(type, fn, options) {
      check(type, 'addEventListener');
      listeners.add(fn, options, capture(options));
    },
    removeEventListener(type, fn, options) {
      check(type, 'removeEventListener');
      listeners.remove(fn, capture(options));
    },
  };

  const change = (payload) => {
    if ((payload !== 'visible' && payload !== 'hidden') || payload === state) return;
    state = payload;
    let stopped = false;
    const event = {
      type: 'visibilitychange',
      target: doc,
      currentTarget: doc,
      bubbles: true,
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
    for (const l of [...listeners]) {
      if (stopped) break;
      try {
        l.call(doc, event);
      } catch (e) {
        g.console?.error?.(e);
      }
    }
    event.currentTarget = null;
  };

  let set = hostListeners.get(VISIBILITY_EVENT);
  if (!set) hostListeners.set(VISIBILITY_EVENT, (set = new Set()));
  set.add(change);
  if (session) {
    session.disposeVisibility = () => {
      set.delete(change);
      listeners.clear();
    };
  }
  Object.defineProperty(g, '__bakeDocument', { value: doc, writable: true, configurable: true, enumerable: false });
  return doc;
}
