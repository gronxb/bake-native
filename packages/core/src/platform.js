// Shared React Native-compatible platform APIs for both `@bake-native/react` and `@bake-native/octane`.

import { recordRead } from './first-screen.js';
import { float32Decimal, hostViewport } from './host-metrics.js';

function getScale() {
  const vp = globalThis.__bnViewport;
  if (vp && typeof vp.scale === 'number' && vp.scale > 0) return float32Decimal(vp.scale);
  if (typeof globalThis.window !== 'undefined' && typeof globalThis.window.devicePixelRatio === 'number') {
    return globalThis.window.devicePixelRatio || 1;
  }
  return 2;
}

function detectOs() {
  const target = typeof __BAKE_TARGET__ !== 'undefined' ? __BAKE_TARGET__ : undefined;
  if (target === 'mac') return 'macos';
  if (target === 'ios' || target === 'android' || target === 'windows' || target === 'web') return target;
  const p = globalThis.__bnPlatform;
  if (p === 'ios' || p === 'android' || p === 'macos' || p === 'windows' || p === 'web') return p;
  if (typeof globalThis.window !== 'undefined' && typeof globalThis.document !== 'undefined') return 'web';
  return 'macos';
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

const dimListeners = new Set();
let lastNotifiedDims = null;
let dimAttachedHostMap = null;
let dimWebAttached = false;

function getFontScale() {
  const vp = globalThis.__bnViewport;
  if (vp && typeof vp.fontScale === 'number' && Number.isFinite(vp.fontScale) && vp.fontScale > 0) {
    return float32Decimal(vp.fontScale);
  }
  const win = typeof globalThis.window !== 'undefined' ? globalThis.window : null;
  const root = typeof globalThis.document !== 'undefined' ? globalThis.document?.documentElement : null;
  if (win && root && typeof win.getComputedStyle === 'function') {
    const px = Number.parseFloat(win.getComputedStyle(root).fontSize);
    if (Number.isFinite(px) && px > 0) return px / 16;
  }
  return 1;
}

function readDimensions() {
  const vp = globalThis.__bnViewport ? hostViewport(globalThis.__bnViewport) : null;
  const win = typeof globalThis.window !== 'undefined' ? globalThis.window : null;
  const width = vp?.width ?? (win ? win.innerWidth : 390);
  const height = vp?.height ?? (win ? win.innerHeight : 844);
  const scale = vp?.scale ?? (win ? win.devicePixelRatio || 1 : 2);
  const fontScale = vp?.fontScale ?? getFontScale();
  const metrics = { width, height, scale, fontScale };
  return { window: metrics, screen: metrics };
}

function dimsEqual(a, b) {
  return (
    a != null &&
    b != null &&
    a.width === b.width &&
    a.height === b.height &&
    a.scale === b.scale &&
    a.fontScale === b.fontScale
  );
}

function emitDimensions(payload) {
  lastNotifiedDims = payload.window;
  for (const fn of [...dimListeners]) {
    try {
      fn(payload);
    } catch (err) {
      globalThis.console?.error?.(err);
    }
  }
}

export function syncDimensions() {
  if (dimListeners.size === 0) return;
  const payload = readDimensions();
  if (dimsEqual(lastNotifiedDims, payload.window)) return;
  emitDimensions(payload);
}

function ensureDimensionsBridge() {
  const hostMap = (globalThis.__bakeHostListeners ??= new Map());
  if (dimAttachedHostMap !== hostMap) {
    for (const eventName of ['__bakeVisualViewport', '__bakeFontScale', 'resize', 'orientationchange']) {
      let set = hostMap.get(eventName);
      if (!set) hostMap.set(eventName, (set = new Set()));
      set.add(syncDimensions);
    }
    dimAttachedHostMap = hostMap;
  }
  if (
    !dimWebAttached &&
    detectOs() === 'web' &&
    typeof globalThis.window !== 'undefined' &&
    typeof globalThis.window.addEventListener === 'function'
  ) {
    dimWebAttached = true;
    globalThis.window.addEventListener('resize', syncDimensions);
  }
}

// The bake renders the first screen in a made-up window, so a first render that reads the
// window's size or pixel ratio fails the build (first-screen-read) instead of baking that size.
export const Dimensions = {
  get(dim) {
    recordRead(`Dimensions.get('${dim === 'screen' ? 'screen' : 'window'}')`);
    const all = readDimensions();
    return dim === 'screen' ? all.screen : all.window;
  },
  addEventListener(type, handler) {
    if (type === 'change' && typeof handler === 'function') {
      ensureDimensionsBridge();
      if (dimListeners.size === 0 || lastNotifiedDims === null) {
        lastNotifiedDims = readDimensions().window;
      }
      dimListeners.add(handler);
    }
    return {
      remove() {
        dimListeners.delete(handler);
        if (dimListeners.size === 0) {
          lastNotifiedDims = null;
        }
      },
    };
  },
  _notify() {
    emitDimensions(readDimensions());
  },
};

function readScale(what) {
  recordRead(`PixelRatio.${what}()`);
  return getScale();
}

export const PixelRatio = {
  get: () => readScale('get'),
  getFontScale: () => {
    recordRead('PixelRatio.getFontScale()');
    return getFontScale();
  },
  getPixelSizeForLayoutSize: (size) => Math.round(size * readScale('getPixelSizeForLayoutSize')),
  roundToNearestPixel: (size) => {
    const scale = readScale('roundToNearestPixel');
    return Math.round(size * scale) / scale;
  },
};

/** The pixel ratio without recording a first-screen read (StyleSheet.hairlineWidth). */
export const pixelScale = getScale;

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
    if (globalThis.native?.Linking?.openURL) return globalThis.native.Linking.openURL(url);
    if (typeof globalThis.window !== 'undefined' && globalThis.window.open) {
      globalThis.window.open(url, '_blank');
    }
  },
  async canOpenURL(url) {
    if (globalThis.native?.Linking?.canOpenURL) return globalThis.native.Linking.canOpenURL(url);
    return /^https?:\/\//i.test(String(url));
  },
  async getInitialURL() {
    if (globalThis.native?.Linking?.getInitialURL) return globalThis.native.Linking.getInitialURL();
    return typeof globalThis.window !== 'undefined' ? (globalThis.window.location?.href ?? null) : null;
  },
  async openSettings() {
    if (globalThis.native?.Linking?.openSettings) return globalThis.native.Linking.openSettings();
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
    if (globalThis.native?.Share?.share) {
      const res = await globalThis.native.Share.share(content);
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

    if (globalThis.native?.BakeDialogs?.showAlert) {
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
        const showAlert = globalThis.native?.BakeDialogs?.showAlert;
        if (!showAlert) return;
        const idx = await showAlert(payload);
        if (typeof idx === 'number' && idx >= 0 && idx < btnList.length) {
          btnList[idx]?.onPress?.();
        } else if (idx === -1) {
          options?.onDismiss?.();
        }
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
      if (globalThis.native?.BakeDialogs?.confirm) {
        void enqueueAlert(async () => {
          const confirmFn = globalThis.native?.BakeDialogs?.confirm;
          if (!confirmFn) return;
          invokeResult(Boolean(await confirmFn(text)));
        });
        return;
      }
      if (typeof globalThis.confirm === 'function') {
        void enqueueAlert(async () => {
          invokeResult(Boolean(await globalThis.confirm(text)));
        });
        return;
      }
      if (typeof console !== 'undefined') console.log('[Alert]', text);
      return;
    }

    const invokeSingle = () => {
      if (btnList.length === 1 && typeof btnList[0]?.onPress === 'function') {
        btnList[0].onPress();
      }
    };
    if (globalThis.native?.BakeDialogs?.alert) {
      void enqueueAlert(async () => {
        const alertFn = globalThis.native?.BakeDialogs?.alert;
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

const backHandlers = [];
let backWatcher = null;

function syncBackWatcher() {
  if (backHandlers.length === 0) {
    if (backWatcher) {
      try {
        backWatcher.destroy?.();
      } catch {}
      backWatcher = null;
    }
    return;
  }
  if (backWatcher || typeof globalThis.CloseWatcher !== 'function') return;
  try {
    const watcher = new globalThis.CloseWatcher();
    watcher.addEventListener('cancel', (event) => {
      for (let i = backHandlers.length - 1; i >= 0; i--) {
        try {
          if (backHandlers[i]() === true) {
            event.preventDefault();
            return;
          }
        } catch (err) {
          globalThis.console?.error?.(err);
        }
      }
    });
    watcher.addEventListener('close', () => {
      if (backWatcher === watcher) backWatcher = null;
      if (backHandlers.length > 0) syncBackWatcher();
    });
    backWatcher = watcher;
  } catch {
    // Hosts without CloseWatcher support fall back to no-op subscriptions.
  }
}

export const BackHandler = {
  addEventListener(eventName, handler) {
    if (eventName !== 'hardwareBackPress' || typeof handler !== 'function') {
      return { remove() {} };
    }
    backHandlers.push(handler);
    syncBackWatcher();
    let removed = false;
    return {
      remove() {
        if (removed) return;
        removed = true;
        const idx = backHandlers.lastIndexOf(handler);
        if (idx !== -1) backHandlers.splice(idx, 1);
        syncBackWatcher();
      },
    };
  },
  exitApp() {
    // No-op on non-Android/web; hosts own app lifecycle.
  },
};

const KEYBOARD_HOST_EVENT = '__bakeKeyboard';
const KEYBOARD_STATE_TO_EVENT = {
  willShow: 'keyboardWillShow',
  didShow: 'keyboardDidShow',
  willHide: 'keyboardWillHide',
  didHide: 'keyboardDidHide',
  move: 'keyboardMove',
};

const kbListeners = new Map();
let kbWindow = null;
let kbState = Object.freeze({
  visible: false,
  height: 0,
  targetHeight: 0,
  bottomInset: 0,
  progress: 0,
  duration: 0,
  state: 'didHide',
});
let kbAttachedHostMap = null;
let kbWebAttached = false;
let kbManualAvoidanceRefs = 0;
let kbExplicitMode = null;

function finiteNum(v, fallback = 0) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function normalizeKeyboardPayload(raw) {
  let obj = raw;
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const state =
    obj.state === 'willShow' ||
    obj.state === 'didShow' ||
    obj.state === 'willHide' ||
    obj.state === 'didHide' ||
    obj.state === 'move'
      ? obj.state
      : finiteNum(obj.height, 0) > 0
        ? 'didShow'
        : 'didHide';
  const height = Math.max(0, finiteNum(obj.height, kbState.height));
  const targetHeight = Math.max(0, finiteNum(obj.targetHeight, height));
  const bottomInset = Math.max(0, finiteNum(obj.bottomInset, kbState.bottomInset));
  const progress = Math.min(1, Math.max(0, finiteNum(obj.progress, height > 0 ? 1 : 0)));
  const duration = Math.max(0, finiteNum(obj.duration, 0));
  const visible =
    typeof obj.visible === 'boolean' ? obj.visible : height > 0 || (state === 'willShow' && targetHeight > 0);
  return Object.freeze({
    visible,
    height,
    targetHeight,
    bottomInset,
    progress,
    duration,
    state,
  });
}

function dispatchKeyboardPayload(raw) {
  const next = normalizeKeyboardPayload(raw);
  if (!next) return;
  // adjustResize can move the keyboard top while the overlap stays at zero.
  const win = readDimensions().window;
  if (
    (!next.visible || (kbWindow?.width === win.width && kbWindow.height === win.height)) &&
    next.state === kbState.state &&
    next.height === kbState.height &&
    next.targetHeight === kbState.targetHeight &&
    next.bottomInset === kbState.bottomInset &&
    next.progress === kbState.progress &&
    next.visible === kbState.visible &&
    next.duration === kbState.duration
  ) {
    return;
  }
  kbState = next;
  kbWindow = win;
  const event = {
    ...next,
    endCoordinates: {
      width: win.width,
      height: next.height,
      screenX: 0,
      screenY: Math.max(0, win.height - next.height),
    },
  };
  const specific = KEYBOARD_STATE_TO_EVENT[next.state];
  if (specific) {
    const set = kbListeners.get(specific);
    if (set) {
      for (const fn of [...set]) {
        try {
          fn(event);
        } catch (err) {
          globalThis.console?.error?.(err);
        }
      }
    }
  }
  const changeSet = kbListeners.get('change');
  if (changeSet) {
    for (const fn of [...changeSet]) {
      try {
        fn(event);
      } catch (err) {
        globalThis.console?.error?.(err);
      }
    }
  }
}

function ensureKeyboardBridge() {
  const hostMap = (globalThis.__bakeHostListeners ??= new Map());
  if (kbAttachedHostMap !== hostMap) {
    let set = hostMap.get(KEYBOARD_HOST_EVENT);
    if (!set) hostMap.set(KEYBOARD_HOST_EVENT, (set = new Set()));
    set.add(dispatchKeyboardPayload);
    kbAttachedHostMap = hostMap;
  }
  if (!kbWebAttached && typeof globalThis.window !== 'undefined' && detectOs() === 'web') {
    const vv = globalThis.window.visualViewport;
    if (vv && typeof vv.addEventListener === 'function') {
      kbWebAttached = true;
      const syncWebKeyboard = () => {
        const innerH = globalThis.window.innerHeight || 0;
        const vvH = vv.height || innerH;
        const rawOverlap = Math.max(0, Math.round((innerH - vvH - (vv.offsetTop || 0)) * 100) / 100);
        // Ignore tiny browser chrome / address-bar deltas (< 80px) on desktop/mobile web.
        const height = rawOverlap >= 80 ? rawOverlap : 0;
        dispatchKeyboardPayload({
          state: height > 0 ? 'didShow' : 'didHide',
          height,
          targetHeight: height,
          bottomInset: 0,
          progress: height > 0 ? 1 : 0,
          duration: 0,
          visible: height > 0,
        });
      };
      vv.addEventListener('resize', syncWebKeyboard);
      vv.addEventListener('scroll', syncWebKeyboard);
    }
  }
}

function syncNativeAvoidanceMode() {
  const mode = kbExplicitMode ?? (kbManualAvoidanceRefs > 0 ? 'manual' : 'auto');
  try {
    globalThis.native?.Keyboard?.setAvoidanceMode?.(mode);
  } catch {
    // Host does not expose Keyboard module (e.g. web or older runtime).
  }
}

export const Keyboard = {
  dismiss() {
    try {
      if (globalThis.native?.Keyboard?.dismiss) {
        globalThis.native.Keyboard.dismiss();
        return;
      }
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
  isVisible() {
    ensureKeyboardBridge();
    return kbState.visible;
  },
  getHeight() {
    ensureKeyboardBridge();
    return kbState.height;
  },
  getState() {
    ensureKeyboardBridge();
    return kbState;
  },
  setAvoidanceMode(mode) {
    kbExplicitMode = mode === 'manual' ? 'manual' : 'auto';
    syncNativeAvoidanceMode();
  },
  addListener(eventName, handler) {
    ensureKeyboardBridge();
    if (typeof eventName !== 'string' || typeof handler !== 'function') {
      return { remove() {} };
    }
    let set = kbListeners.get(eventName);
    if (!set) kbListeners.set(eventName, (set = new Set()));
    set.add(handler);
    return {
      remove() {
        set.delete(handler);
      },
    };
  },
  removeAllListeners(eventName) {
    if (typeof eventName === 'string') {
      kbListeners.delete(eventName);
    } else {
      kbListeners.clear();
    }
  },
  _syncScroll: syncKeyboardScroll,
  _acquireManualAvoidance() {
    ensureKeyboardBridge();
    let released = false;
    kbManualAvoidanceRefs += 1;
    if (kbManualAvoidanceRefs === 1 && kbExplicitMode === null) {
      syncNativeAvoidanceMode();
    }
    return () => {
      if (released) return;
      released = true;
      kbManualAvoidanceRefs = Math.max(0, kbManualAvoidanceRefs - 1);
      if (kbManualAvoidanceRefs === 0 && kbExplicitMode === null) {
        syncNativeAvoidanceMode();
      }
    };
  },
  _dispatch(payload) {
    ensureKeyboardBridge();
    dispatchKeyboardPayload(payload);
  },
  _resetForTest() {
    kbListeners.clear();
    kbManualAvoidanceRefs = 0;
    kbExplicitMode = null;
    kbAttachedHostMap = null;
    kbWindow = null;
    kbState = Object.freeze({
      visible: false,
      height: 0,
      targetHeight: 0,
      bottomInset: 0,
      progress: 0,
      duration: 0,
      state: 'didHide',
    });
  },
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
  const below = f.bottom + bottomOffset - Math.min(box.bottom, viewport - keyboardHeight);
  if (below > 0) return below;
  const above = box.top - f.top;
  return above > 0 ? -above : 0;
}

// Keep the scroll origin across focus changes. On dismissal interpolate from the user's
// current position, including any manual scroll while the keyboard was open.
function syncKeyboardScroll(session, el, field, kb, bottomOffset, disableRestore) {
  if (!kb?.visible) {
    if (session.origin != null && !disableRestore) el.scrollTo({ top: session.origin });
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
  if (!delta) return;
  const top = el.scrollTop;
  session.origin ??= top;
  let next = top + delta;
  if (session.showFrom != null && kb.targetHeight > 0 && kb.state !== 'didShow') {
    next = session.showFrom + (next - session.showFrom) * kb.progress;
  }
  if (next !== top) el.scrollTo({ top: Math.max(0, next), behavior: smooth ? 'smooth' : 'auto' });
}
