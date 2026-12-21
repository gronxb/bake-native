// Shared React Native-compatible platform APIs for both `@bake-native/react` and `@bake-native/octane`.

import { parseKeyboardBinding } from './keyboard-frame.js';
import { revealDelta } from './keyboard-geometry.js';
import { createKeyboardBridge } from './keyboard.js';
import { detectOs, readDimensions } from './dimensions.js';
export { Dimensions, PixelRatio, pixelScale, syncDimensions } from './dimensions.js';
export { BackHandler } from './back-handler.js';
import { NativeModuleRegistry } from './native.js';
const nativeFn = (mod, fn) => { const m = NativeModuleRegistry.get(mod); return m && fn in m && typeof m[fn] === 'function' ? m[fn] : null; };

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
    const fn = nativeFn('Linking', 'openURL');
    if (fn) return fn(url);
    if (typeof globalThis.window !== 'undefined' && globalThis.window.open) globalThis.window.open(url, '_blank');
  },
  async canOpenURL(url) {
    const fn = nativeFn('Linking', 'canOpenURL');
    if (fn) return fn(url);
    return /^https?:\/\//i.test(String(url));
  },
  async getInitialURL() {
    const fn = nativeFn('Linking', 'getInitialURL');
    if (fn) return fn();
    return typeof globalThis.window !== 'undefined' ? (globalThis.window.location?.href ?? null) : null;
  },
  async openSettings() {
    const fn = nativeFn('Linking', 'openSettings');
    if (fn) return fn();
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
    const fn = nativeFn('Share', 'share');
    if (fn) {
      const res = await fn(content);
      return { action: res?.action === 'dismissed' ? 'dismissedAction' : 'sharedAction' };
    }
    return { action: 'sharedAction' };
  },
};

const alertQueue = [];
let alertRunning = false;

function drainAlertQueue() {
  if (alertRunning || alertQueue.length === 0) return;
  alertRunning = true;
  const run = alertQueue.shift();
  const finish = () => {
    alertRunning = false;
    drainAlertQueue();
  };
  try {
    const out = run();
    if (out && typeof out.then === 'function') out.then(finish, finish);
    else finish();
  } catch {
    finish();
  }
}

function enqueueAlert(run) {
  alertQueue.push(run);
  drainAlertQueue();
}

export const Alert = {
  alert(title, message, buttons, options) {
    const titleStr = title == null ? '' : String(title);
    const msgStr = message == null ? '' : String(message);
    const btnList = Array.isArray(buttons) ? buttons : [];
    const cancelable = Boolean(options?.cancelable);

    if (nativeFn('BakeDialogs', 'showAlert')) {
      const payload = JSON.stringify({
        title: titleStr,
        message: msgStr,
        buttons: btnList.map((b) => ({
          text: b?.text != null && String(b.text).length > 0 ? String(b.text) : 'OK',
          style: b?.style === 'cancel' || b?.style === 'destructive' ? b.style : 'default',
        })),
        cancelable,
      });
      void enqueueAlert(async () => {
        const showAlert = nativeFn('BakeDialogs', 'showAlert');
        if (!showAlert) return;
        const idx = await showAlert(payload);
        if (typeof idx === 'number' && idx >= 0 && idx < btnList.length) btnList[idx]?.onPress?.();
        else if (idx === -1) options?.onDismiss?.();
      });
      return;
    }

    const text = msgStr ? (titleStr ? `${titleStr}\n${msgStr}` : msgStr) : titleStr;
    if (btnList.length >= 2) {
      const cancelBtn = btnList.find((b) => b?.style === 'cancel') ?? btnList[0];
      const confirmBtn = btnList.find((b) => b !== cancelBtn) ?? btnList[btnList.length - 1];
      const invokeResult = (accepted) => {
        if (accepted) confirmBtn?.onPress?.();
        else cancelBtn?.onPress?.();
      };
      if (nativeFn('BakeDialogs', 'confirm')) {
        void enqueueAlert(async () => {
          const confirmFn = nativeFn('BakeDialogs', 'confirm');
          if (confirmFn) invokeResult(Boolean(await confirmFn(text)));
        });
        return;
      }
      if (typeof globalThis.confirm === 'function') {
        void enqueueAlert(async () => invokeResult(Boolean(await globalThis.confirm(text))));
        return;
      }
      if (typeof console !== 'undefined') console.log('[Alert]', text);
      return;
    }

    const invokeSingle = () => {
      if (btnList.length === 1 && typeof btnList[0]?.onPress === 'function') btnList[0].onPress();
    };
    if (nativeFn('BakeDialogs', 'alert')) {
      void enqueueAlert(async () => {
        const alertFn = nativeFn('BakeDialogs', 'alert');
        if (!alertFn) return;
        await alertFn(text);
        invokeSingle();
      });
    } else if (typeof globalThis.alert === 'function') {
      void enqueueAlert(async () => {
        await globalThis.alert(text);
        invokeSingle();
      });
    } else {
      if (typeof console !== 'undefined') console.log('[Alert]', text);
      invokeSingle();
    }
  },
};

const APP_STATE_HOST_EVENTS = ['__bakeVisibility', '__bakeAppState'];
const appStateListeners = new Set();
let currentAppState =
  typeof globalThis.document !== 'undefined' && globalThis.document.visibilityState === 'hidden'
    ? 'background'
    : 'active';
let appStateAttachedHostMap = null;
let appStateWebAttached = false;

function normalizeAppState(raw) {
  if (raw === 'visible' || raw === 'active') return 'active';
  if (raw === 'hidden' || raw === 'background') return 'background';
  if (raw === 'inactive' || raw === 'unknown' || raw === 'extension') return raw;
  return null;
}

function dispatchAppState(raw) {
  const next = normalizeAppState(raw);
  if (!next || next === currentAppState) return;
  currentAppState = next;
  for (const fn of [...appStateListeners]) {
    try {
      fn(next);
    } catch (err) {
      globalThis.console?.error?.(err);
    }
  }
}

function ensureAppStateBridge() {
  const hostMap = (globalThis.__bakeHostListeners ??= new Map());
  if (appStateAttachedHostMap !== hostMap) {
    for (const eventName of APP_STATE_HOST_EVENTS) {
      let set = hostMap.get(eventName);
      if (!set) hostMap.set(eventName, (set = new Set()));
      set.add(dispatchAppState);
    }
    appStateAttachedHostMap = hostMap;
  }
  if (
    !appStateWebAttached &&
    detectOs() === 'web' &&
    typeof globalThis.document !== 'undefined' &&
    typeof globalThis.document.addEventListener === 'function'
  ) {
    appStateWebAttached = true;
    globalThis.document.addEventListener('visibilitychange', () => {
      dispatchAppState(globalThis.document.visibilityState);
    });
  }
}

ensureAppStateBridge();

export const AppState = {
  get currentState() {
    ensureAppStateBridge();
    return currentAppState;
  },
  addEventListener(type, handler) {
    if (type === 'change' && typeof handler === 'function') {
      ensureAppStateBridge();
      appStateListeners.add(handler);
      return {
        remove() {
          appStateListeners.delete(handler);
        },
      };
    }
    return { remove() {} };
  },
};

const keyboardBridge = createKeyboardBridge({ readDimensions, detectOs });

export const Keyboard = {
  ...keyboardBridge,
  dismiss() {
    try {
      const dismissFn = nativeFn('Keyboard', 'dismiss');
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

/**
 * How far (px, + down) `scroller` has to scroll so `field` inside it sits `bottomOffset` px above
 * a keyboard of `keyboardHeight` and below the scroller's top. 0 when it already does, or when
 * the field is not inside the scroller.
 */
export function revealFieldDelta(scroller, field, keyboardHeight, bottomOffset = 0) {
  if (!scroller || !field || !scroller.contains(field)) return 0;
  const viewport =
    detectOs() === 'web' && globalThis.window?.innerHeight
      ? globalThis.window.innerHeight
      : readDimensions().window.height;
  const box = scroller.getBoundingClientRect();
  const f = field.getBoundingClientRect();
  return revealDelta(f.top, f.bottom, box.top, box.bottom, viewport - keyboardHeight, bottomOffset);
}

// Keep the scroll origin across focus changes. On dismissal interpolate from the user's
// current position, including any manual scroll while the keyboard was open.
function syncKeyboardScroll(session, el, field, kb, bottomOffset, disableRestore) {
  // Android sends node scroll events only to subscribed views. Keep scrollTop
  // current for restoration and for adjustResize events without a willShow.
  if (detectOs() === 'android' && session.scroller !== el) {
    session.scroller = el;
    el.addEventListener('scroll', () => {});
  }
  if (!kb?.visible) {
    if (session.origin != null && !disableRestore && el.scrollTop !== session.origin)
      el.scrollTo({ top: session.origin });
    session.origin = session.showFrom = session.hideFrom = null;
    session.shown = false;
    return;
  }
  const planScroll = globalThis.__bakeTextFields?.planScroll;
  if (kb.state === 'willShow') session.showFrom = el.scrollTop;
  if (kb.state === 'willHide') session.hideFrom = el.scrollTop;
  if (kb.state === 'willShow' || kb.state === 'didShow') session.hideFrom = null;
  if (session.hideFrom != null) {
    if (session.origin != null && !disableRestore) {
      if (planScroll) return planScroll(el, session.hideFrom, session.origin);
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
  if (delta === 0) {
    if (planScroll && kb.state === 'willShow' && field && el.contains(field))
      planScroll(el, bottomOffset, 0);
    return;
  }
  const top = el.scrollTop;
  session.origin ??= top;
  let next = top + delta;
  if (planScroll && kb.state === 'willShow' && !smooth) return planScroll(el, bottomOffset, delta);
  if (session.showFrom != null && kb.targetHeight > 0 && kb.state !== 'didShow') {
    next = session.showFrom + (next - session.showFrom) * kb.progress;
  }
  // A manual scroll can overtake an interpolated frame in either direction.
  if ((next - top) * delta > 0) el.scrollTo({ top: next, behavior: smooth ? 'smooth' : 'auto' });
}
