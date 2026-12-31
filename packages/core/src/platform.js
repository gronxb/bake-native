// Shared React Native-compatible platform APIs for both `@bake-native/react` and `@bake-native/octane`.

import { parseKeyboardBinding } from './keyboard-frame.js';
import { revealDelta } from './keyboard-geometry.js';
import { createKeyboardBridge } from './keyboard.js';
import { detectOs, readDimensions } from './dimensions.js';
export { Dimensions, PixelRatio, pixelScale, syncDimensions } from './dimensions.js';
export { BackHandler } from './back-handler.js';
import { NativeModuleRegistry } from './native.js';
// Each caller names its module literally: with a computed name, the build must count a call to every module.
const nativeFn = (m, fn) => (m && fn in m && typeof m[fn] === 'function' ? m[fn] : null);

const WEB = typeof __BAKE_TARGET__ === 'undefined' || __BAKE_TARGET__ === 'web';
const silent = new Set();
/** A call that ends without effect must not look like one that worked. Once for each member in a root. */
function doesNothing(member) {
  if (WEB || silent.has(member)) return;
  silent.add(member);
  console.warn(`${member} does nothing: this app has no native part for it. Ask hasNative('${member}') first.`);
}

export const Platform = {
  get OS() {
    return detectOs();
  },
  Version: 1,
  isTV: false,
  select(specifics) {
    if (!specifics) return undefined;
    const os = detectOs();
    if (os in specifics) return specifics[os];
    if ((os === 'ios' || os === 'android' || os === 'macos' || os === 'windows') && 'native' in specifics) {
      return specifics.native;
    }
    return specifics.default;
  },
};

const linkingListeners = new Set();
const pendingLinkingUrls = [];
let linkingAttachedHostMap = null;

function dispatchLinkingUrl(payload) {
  const url = typeof payload === 'string' ? payload : typeof payload?.url === 'string' ? payload.url : '';
  if (!url) return;
  if (linkingListeners.size === 0) {
    if (pendingLinkingUrls.length < 32) pendingLinkingUrls.push(url);
    return;
  }
  const event = { url };
  for (const fn of [...linkingListeners]) {
    try {
      fn(event);
    } catch (err) {
      globalThis.console?.error?.(err);
    }
  }
}

function ensureLinkingBridge() {
  const hostMap = (globalThis.__bakeHostListeners ??= new Map());
  if (linkingAttachedHostMap !== hostMap) {
    let set = hostMap.get('url');
    if (!set) hostMap.set('url', (set = new Set()));
    set.add(dispatchLinkingUrl);
    linkingAttachedHostMap = hostMap;
  }
}

ensureLinkingBridge();

export const Linking = {
  async openURL(url) {
    const fn = nativeFn(NativeModuleRegistry.get('Linking'), 'openURL');
    if (fn) return fn(url);
    if (typeof globalThis.window !== 'undefined' && globalThis.window.open) globalThis.window.open(url, '_blank');
    else doesNothing('Linking.openURL');
  },
  async canOpenURL(url) {
    const fn = nativeFn(NativeModuleRegistry.get('Linking'), 'canOpenURL');
    if (fn) return fn(url);
    return /^https?:\/\//i.test(String(url));
  },
  async getInitialURL() {
    const fn = nativeFn(NativeModuleRegistry.get('Linking'), 'getInitialURL');
    if (fn) return fn();
    return typeof globalThis.window !== 'undefined' ? (globalThis.window.location?.href ?? null) : null;
  },
  async openSettings() {
    const fn = nativeFn(NativeModuleRegistry.get('Linking'), 'openSettings');
    if (fn) return fn();
    doesNothing('Linking.openSettings');
  },
  addEventListener(type, handler) {
    if (type === 'url' && typeof handler === 'function') {
      ensureLinkingBridge();
      linkingListeners.add(handler);
      if (pendingLinkingUrls.length > 0) {
        const queued = pendingLinkingUrls.splice(0, pendingLinkingUrls.length);
        for (const url of queued) {
          try {
            handler({ url });
          } catch (err) {
            globalThis.console?.error?.(err);
          }
        }
      }
      return {
        remove() {
          linkingListeners.delete(handler);
        },
      };
    }
    return { remove() {} };
  },
};

export const Share = {
  sharedAction: 'sharedAction',
  dismissedAction: 'dismissedAction',
  async share(content) {
    const fn = nativeFn(NativeModuleRegistry.get('Share'), 'share');
    if (fn) {
      const res = await fn(content);
      return { action: res?.action === 'dismissed' ? 'dismissedAction' : 'sharedAction' };
    }
    doesNothing('Share.share');
    const error = new Error('Share.share is unavailable in this app');
    error.code = 'E_UNAVAILABLE';
    throw error;
  },
};

export { Alert, AppState } from './app-state.js';

const keyboardBridge = createKeyboardBridge({ readDimensions, detectOs });

export const Keyboard = {
  ...keyboardBridge,
  dismiss() {
    try {
      const dismissFn = nativeFn(NativeModuleRegistry.get('Keyboard'), 'dismiss');
      if (dismissFn) { dismissFn(); return; }
    } catch {
      // Ignore host dismissal errors.
    }
    if (typeof globalThis.document !== 'undefined') {
      const active = globalThis.document.activeElement;
      if (active && typeof active.blur === 'function') {
        active.blur();
      }
    }
  },
  _parseBinding: parseKeyboardBinding,
  _syncScroll: syncKeyboardScroll,
};

// --- Focused text field and keyboard control ---
// The text field the soft keyboard edits, its document order and focus moves, the same on every
// target: the DOM on the web, the runtime's tree on native (host-runtime.js
// __bakeTextFields: tree order, the focused field, focus, and focus changes from the host).

const NON_TEXT_INPUT = new Set([
  'checkbox',
  'radio',
  'range',
  'button',
  'submit',
  'reset',
  'hidden',
  'file',
  'color',
  'image',
]);

function isWebTextField(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') return !NON_TEXT_INPUT.has(String(el.type || '').toLowerCase());
  return el.isContentEditable === true;
}

const focusWatchers = new Set();
let focusedField = null;
let lastField = null;
let focusAttached = false;

function setFocusedField(el) {
  if (el === focusedField) return;
  focusedField = el;
  if (el) lastField = el;
  for (const fn of [...focusWatchers]) {
    try {
      fn(el);
    } catch (err) {
      globalThis.console?.error?.(err);
    }
  }
}

function ensureFocusBridge() {
  if (focusAttached) return;
  const bridge = globalThis.__bakeTextFields;
  if (bridge) {
    focusAttached = true;
    const active = bridge.active();
    focusedField = active && bridge.isTextField(active) ? active : null;
    const last = focusedField ?? bridge.last?.();
    if (last && bridge.isTextField(last)) lastField = last;
    bridge.watch((el) => setFocusedField(el && bridge.isTextField(el) ? el : null));
    return;
  }
  const doc = globalThis.document;
  if (!doc || typeof doc.addEventListener !== 'function') return;
  focusAttached = true;
  if (isWebTextField(doc.activeElement)) focusedField = lastField = doc.activeElement;
  doc.addEventListener('focusin', (e) => setFocusedField(isWebTextField(e.target) ? e.target : null), true);
  doc.addEventListener(
    'focusout',
    () => {
      // Moving between fields runs focusout before focusin: settle once focus has landed.
      queueMicrotask(() => setFocusedField(isWebTextField(doc.activeElement) ? doc.activeElement : null));
    },
    true,
  );
}

function textFieldOrder() {
  const bridge = globalThis.__bakeTextFields;
  if (bridge) return bridge.order();
  const doc = globalThis.document;
  if (!doc || typeof doc.querySelectorAll !== 'function') return [];
  return Array.from(doc.querySelectorAll('input, textarea, [contenteditable]')).filter(
    (el) => isWebTextField(el) && !el.disabled && !el.readOnly && el.getClientRects().length > 0,
  );
}

function focusField(el) {
  const bridge = globalThis.__bakeTextFields;
  if (bridge) bridge.focus(el);
  else el.focus();
}

/** The focused text field, and each change of it (null: no text field has focus). */
export const FocusedInput = {
  current() {
    ensureFocusBridge();
    return focusedField;
  },
  addListener(handler) {
    ensureFocusBridge();
    if (typeof handler !== 'function') return { remove() {} };
    focusWatchers.add(handler);
    return {
      remove() {
        focusWatchers.delete(handler);
      },
    };
  },
  _resetForTest() {
    focusWatchers.clear();
    focusedField = lastField = null;
    focusAttached = false;
  },
};

/** The text field before (-1) or after (+1) the focused one, or the last focused one (0). */
function neighborField(step) {
  ensureFocusBridge();
  const from = focusedField ?? lastField;
  if (step === 0) return from;
  const order = textFieldOrder();
  const i = from ? order.indexOf(from) : -1;
  if (i < 0) return step > 0 ? (order[0] ?? null) : (order[order.length - 1] ?? null);
  return order[i + step] ?? null;
}

const FOCUS_STEP = { next: 1, prev: -1, current: 0 };

export const KeyboardController = {
  /** Hides the keyboard and blurs the focused field. */
  dismiss() {
    Keyboard.dismiss();
  },
  /** Moves focus to the next or previous text field in document order, or back to the last
   *  focused one (`current`, which shows the keyboard again). Returns whether focus moved. */
  setFocusTo(direction) {
    const step = FOCUS_STEP[direction];
    if (step === undefined) throw new TypeError(`setFocusTo: expected 'next', 'prev' or 'current', got ${direction}`);
    const target = neighborField(step);
    if (!target) return false;
    focusField(target);
    return true;
  },
  /** Whether setFocusTo(direction) has a field to move to. */
  canFocus(direction) {
    const step = FOCUS_STEP[direction];
    if (step === undefined) return false;
    const target = neighborField(step);
    return target != null && (step === 0 || target !== (focusedField ?? lastField));
  },
  isVisible() {
    return Keyboard.isVisible();
  },
  state() {
    return Keyboard.getState();
  },
};

/**
 * A Keyboard 'change' listener that calls `handlers()`'s `onStart` when the keyboard starts to
 * show or hide (with the height and progress it moves to), `onMove` on each animation frame and
 * `onEnd` once it settles. Every show and hide runs onStart then onEnd, also where the platform
 * reports only the end (the web). Shared by the React and Octane useKeyboardHandler.
 */
export function keyboardPhaseListener(handlers) {
  let moving = false;
  const event = (e, height, progress) => ({ height, progress, duration: e.duration, target: FocusedInput.current() });
  const start = (e) => {
    moving = true;
    const opening = e.visible && e.targetHeight > 0;
    handlers()?.onStart?.(event(e, opening ? e.targetHeight : 0, opening ? 1 : 0));
  };
  return (e) => {
    if (e.state === 'willShow' || e.state === 'willHide') {
      start(e);
    } else if (e.state === 'move') {
      if (!moving) start(e);
      handlers()?.onMove?.(event(e, e.height, e.progress));
    } else {
      if (!moving) start(e);
      moving = false;
      handlers()?.onEnd?.(event(e, e.height, e.progress));
    }
  };
}

/** The keyboard's height once its animation ends (0 while hidden or hiding). */
export function settledKeyboardHeight(state) {
  return state.visible ? Math.max(state.targetHeight, state.height) : 0;
}

/** The BakeNative root viewport's top edge in OS window coordinates (0 on web or when at origin). */
function readRootWindowTop() {
  const bn = globalThis.__bn;
  if (typeof bn?.rootWindowOrigin === 'function') return Number(bn.rootWindowOrigin()?.y) || 0;
  return typeof bn?.root === 'function' && typeof bn?.rect === 'function' ? Number(bn.rect(bn.root())?.y) || 0 : 0;
}

/**
 * How far (px, + down) `scroller` has to scroll so `field` inside it sits `bottomOffset` px above
 * a keyboard of `keyboardHeight` and below the scroller's top. 0 when it already does, or when
 * the field is not inside the scroller.
 */
export function revealFieldDelta(scroller, field, keyboardHeight, bottomOffset = 0) {
  if (!scroller || !field || !scroller.contains(field)) return 0;
  const isWeb = detectOs() === 'web';
  const viewport =
    isWeb && globalThis.window?.innerHeight
      ? globalThis.window.innerHeight
      : readDimensions().window.height;
  const rootTop = isWeb ? 0 : readRootWindowTop();
  const box = scroller.getBoundingClientRect();
  const f = field.getBoundingClientRect();
  return revealDelta(f.top, f.bottom, box.top, box.bottom, rootTop + viewport - keyboardHeight, bottomOffset);
}

// Native: the core measures the focused field, scrolls, and keeps the offset to go back to. This says
// only when. The actions are those of bake-core's focus_scroll.rs.
const REVEAL = 0;
const REVEAL_SMOOTH = 1;
const RESTORE = 2;
const FORGET = 3;

function syncNativeKeyboardScroll(scrollToFocus, session, el, field, kb, bottomOffset, disableRestore) {
  if (!kb?.visible) {
    if (session.open) scrollToFocus(el, 0, disableRestore ? FORGET : RESTORE);
    session.open = session.shown = session.hiding = false;
    return;
  }
  session.open = true;
  if (kb.state !== 'move') session.hiding = kb.state === 'willHide';
  if (session.hiding) {
    if (!disableRestore) scrollToFocus(el, 0, RESTORE);
    return;
  }
  // Field changes can also resize an already open keyboard with a zero-duration
  // willShow/didShow pair. Keep the native smooth scroll through both events.
  const smooth = session.shown && kb.duration === 0;
  if (kb.state === 'didShow') session.shown = true;
  if (field) scrollToFocus(el, bottomOffset, smooth ? REVEAL_SMOOTH : REVEAL);
}

// Web. Keep the scroll origin across focus changes. On dismissal interpolate from the user's
// current position, including any manual scroll while the keyboard was open.
function syncKeyboardScroll(session, el, field, kb, bottomOffset, disableRestore) {
  // Android sends node scroll events only to subscribed views. Keep scrollTop
  // current for restoration and for adjustResize events without a willShow.
  if (detectOs() === 'android' && session.scroller !== el) {
    session.scroller = el;
    el.addEventListener('scroll', () => {});
  }
  const scrollToFocus = globalThis.__bakeTextFields?.scrollToFocus;
  if (scrollToFocus) {
    syncNativeKeyboardScroll(scrollToFocus, session, el, field, kb, bottomOffset, disableRestore);
    return;
  }
  if (!kb?.visible) {
    if (session.origin != null && !disableRestore && el.scrollTop !== session.origin)
      el.scrollTo({ top: session.origin });
    session.origin = session.showFrom = session.hideFrom = null;
    session.shown = false;
    return;
  }
  if (kb.state === 'willShow') session.showFrom = el.scrollTop;
  if (kb.state === 'willHide') session.hideFrom = el.scrollTop;
  if (kb.state === 'willShow' || kb.state === 'didShow') session.hideFrom = null;
  if (session.hideFrom != null) {
    if (session.origin != null && !disableRestore) {
      el.scrollTo({ top: session.origin + (session.hideFrom - session.origin) * kb.progress });
    }
    return;
  }

  // Field changes can also resize an already open keyboard with a zero-duration
  // willShow/didShow pair. Keep the native smooth scroll through both events.
  const smooth = session.shown && kb.duration === 0;
  if (kb.state === 'didShow') session.shown = true;
  // Animate to the final clearance, including the toolbar. With adjustResize the
  // viewport itself shrinks, so follow the measured geometry even at zero overlap.
  const delta = revealFieldDelta(el, field, settledKeyboardHeight(kb), bottomOffset);
  if (delta === 0) return;
  const top = el.scrollTop;
  session.origin ??= top;
  let next = top + delta;
  if (session.showFrom != null && kb.targetHeight > 0 && kb.state !== 'didShow') {
    next = session.showFrom + (next - session.showFrom) * kb.progress;
  }
  // A manual scroll can overtake an interpolated frame in either direction.
  if ((next - top) * delta > 0) el.scrollTo({ top: next, behavior: smooth ? 'smooth' : 'auto' });
}
