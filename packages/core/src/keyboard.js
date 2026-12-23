import {
  hasExplicitEndCoordinates,
  normalizeKeyboardEndCoordinates,
  normalizeKeyboardPayload,
  parseKeyboardObject,
  webKeyboardFrame,
} from './keyboard-frame.js';

function readWebSurfaceRect() {
  const doc = globalThis.document;
  if (!doc) return null;
  const active = doc.activeElement;
  let surface = null;
  if (active && typeof active.closest === 'function') {
    surface =
      active.closest('dialog[open], [role="dialog"][aria-modal="true"]') || active.closest('[data-bake-root], #root');
  }
  if (!surface && typeof doc.querySelector === 'function') {
    surface =
      doc.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') ||
      doc.querySelector('[data-bake-root], #root');
  }
  if (!surface || typeof surface.getBoundingClientRect !== 'function') return null;
  const rect = surface.getBoundingClientRect();
  return rect && rect.height > 0 ? rect : null;
}

export function createKeyboardBridge({ readDimensions, detectOs }) {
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
  let kbEndCoordinates = null;
  let kbHasRealCoords = false;
  const hidden = normalizeKeyboardPayload({ height: 0, bottomInset: 0 }, {});
  let kbState = hidden;
  let kbAttachedHostMap = null;
  let kbWebAttached = false;
  let kbWebCleanup = null;

  function observeKeyboard() {
    if (!globalThis.__bn?.observeKeyboard) return;
    const motion = kbListeners.get('change')?.size || kbListeners.get('keyboardMove')?.size;
    globalThis.__bn.observeKeyboard(1, !!motion);
    globalThis.__bn.observeKeyboard(2, [...kbListeners.values()].some((set) => set.size));
  }

  function currentKeyboard() {
    ensureKeyboardBridge();
    const raw = globalThis.__bn?.keyboardState?.();
    if (raw) {
      const obj = parseKeyboardObject(raw);
      const next = normalizeKeyboardPayload(obj, kbState);
      if (next) {
        if (Object.keys(next).some((key) => next[key] !== kbState[key])) kbState = next;
        if (hasExplicitEndCoordinates(obj)) {
          kbEndCoordinates = normalizeKeyboardEndCoordinates(obj, next, readDimensions().window);
          kbHasRealCoords = true;
        }
      }
    }
    return kbState;
  }

  function coordsEqual(a, b) {
    return (
      a != null &&
      b != null &&
      a.width === b.width &&
      a.height === b.height &&
      a.screenX === b.screenX &&
      a.screenY === b.screenY
    );
  }

  function dispatchKeyboardPayload(raw) {
    const obj = parseKeyboardObject(raw ?? globalThis.__bn?.keyboardState?.());
    const next = normalizeKeyboardPayload(obj, kbState);
    if (!next) return;
    // adjustResize or a real frame move (e.g. card above keyboard) can change endCoordinates while overlap stays zero.
    const win = readDimensions().window;
    const explicitCoords = hasExplicitEndCoordinates(obj);
    const endCoordinates = normalizeKeyboardEndCoordinates(obj, next, win);
    if (
      raw != null &&
      coordsEqual(kbEndCoordinates, endCoordinates) &&
      (!next.visible || (kbWindow?.width === win.width && kbWindow?.height === win.height)) &&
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
    kbEndCoordinates = endCoordinates;
    kbHasRealCoords = explicitCoords;
    const event = {
      ...next,
      endCoordinates,
    };
    for (const name of [KEYBOARD_STATE_TO_EVENT[next.state], 'change']) {
      const set = kbListeners.get(name);
      if (!set) continue;
      for (const fn of [...set]) {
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
      const win = globalThis.window;
      const vv = win.visualViewport;
      if (vv && typeof vv.addEventListener === 'function') {
        kbWebAttached = true;
        const syncWebKeyboard = () =>
          dispatchKeyboardPayload(
            webKeyboardFrame(win.innerHeight || 0, vv, readWebSurfaceRect(), win.innerWidth || 0),
          );
        syncWebKeyboard();
        vv.addEventListener('resize', syncWebKeyboard);
        vv.addEventListener('scroll', syncWebKeyboard);
        const hasWinListeners = typeof win.addEventListener === 'function';
        if (hasWinListeners) {
          win.addEventListener('scroll', syncWebKeyboard, { passive: true });
          win.addEventListener('resize', syncWebKeyboard);
        }
        kbWebCleanup = () => {
          vv.removeEventListener?.('resize', syncWebKeyboard);
          vv.removeEventListener?.('scroll', syncWebKeyboard);
          if (hasWinListeners) {
            win.removeEventListener?.('scroll', syncWebKeyboard);
            win.removeEventListener?.('resize', syncWebKeyboard);
          }
        };
      }
    }
  }

  return {
    isVisible() {
      return currentKeyboard().visible;
    },
    getHeight() {
      return currentKeyboard().height;
    },
    getState() {
      return currentKeyboard();
    },
    addListener(eventName, handler) {
      if (typeof eventName !== 'string' || typeof handler !== 'function') {
        return { remove() {} };
      }
      let set = kbListeners.get(eventName);
      if (!set) kbListeners.set(eventName, (set = new Set()));
      set.add(handler);
      ensureKeyboardBridge();
      observeKeyboard();
      return {
        remove() {
          set.delete(handler);
          observeKeyboard();
        },
      };
    },
    removeAllListeners(eventName) {
      if (typeof eventName === 'string') {
        kbListeners.delete(eventName);
      } else {
        kbListeners.clear();
      }
      observeKeyboard();
    },
    // Add after the element's current transform, including CSS animations. Cancel only our effect.
    _webLift(y, ref) {
      if (!y) return ref;
      const lift = (view) => {
        const el = view?.$$bakeView ?? view;
        const animation = el?.animate?.(
          { transform: [`translateY(${y}px)`, `translateY(${y}px)`] },
          { composite: 'add', fill: 'both', duration: 0 },
        );
        return () => animation?.cancel();
      };
      return ref == null ? lift : [ref, lift];
    },
    _endCoordinates() {
      currentKeyboard();
      return kbHasRealCoords ? kbEndCoordinates : null;
    },
    _dispatch(payload) {
      ensureKeyboardBridge();
      dispatchKeyboardPayload(payload);
    },
    _resetForTest() {
      kbWebCleanup?.();
      kbWebCleanup = null;
      kbListeners.clear();
      kbWebAttached = false;
      kbAttachedHostMap = null;
      kbWindow = null;
      kbEndCoordinates = null;
      kbHasRealCoords = false;
      kbState = hidden;
    },
  };
}
