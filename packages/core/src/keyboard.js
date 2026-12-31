import { normalizeKeyboardPayload, webKeyboardFrame } from './keyboard-frame.js';

// Register on the existing Signal root so focused events follow the usual propagation rules.
export function rootKeyListener(session) {
  return (type, handler, capture) => {
    const name = capture ? type + 'capture' : type;
    session.registerRefListener(0, name, handler);
    return { remove: () => session.unregisterRefListener(0, name, handler) };
  };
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
  const hidden = normalizeKeyboardPayload({ height: 0, bottomInset: 0 }, {});
  let kbState = hidden;
  let kbAttachedHostMap = null;
  let kbWebAttached = false;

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
      const next = normalizeKeyboardPayload(raw, kbState);
      if (next && Object.keys(next).some((key) => next[key] !== kbState[key])) kbState = next;
    }
    return kbState;
  }

  function dispatchKeyboardPayload(raw) {
    const next = normalizeKeyboardPayload(raw ?? globalThis.__bn?.keyboardState?.(), kbState);
    if (!next) return;
    // adjustResize can move the keyboard top while the overlap stays at zero.
    const win = readDimensions().window;
    if (
      raw != null &&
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
    const event = {
      ...next,
      endCoordinates: {
        width: win.width,
        height: next.height,
        screenX: 0,
        screenY: Math.max(0, win.height - next.height),
      },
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
      const vv = globalThis.window.visualViewport;
      if (vv && typeof vv.addEventListener === 'function') {
        kbWebAttached = true;
        const syncWebKeyboard = () => dispatchKeyboardPayload(webKeyboardFrame(globalThis.window.innerHeight || 0, vv));
        syncWebKeyboard();
        vv.addEventListener('resize', syncWebKeyboard);
        vv.addEventListener('scroll', syncWebKeyboard);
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
    addKeyListener(type, handler, options) {
      if ((type !== 'keydown' && type !== 'keyup') || typeof handler !== 'function') {
        throw new TypeError('Expected keydown or keyup and a keyboard event handler');
      }
      const capture = !!options?.capture;
      const listen = globalThis.__bakeTextFields?.listenKey;
      if (listen) return listen(type, handler, capture);
      const target = globalThis.window;
      target?.addEventListener?.(type, handler, capture);
      return { remove: () => target?.removeEventListener?.(type, handler, capture) };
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
    _dispatch(payload) {
      ensureKeyboardBridge();
      dispatchKeyboardPayload(payload);
    },
    _resetForTest() {
      kbListeners.clear();
      kbWebAttached = false;
      kbAttachedHostMap = null;
      kbWindow = null;
      kbState = hidden;
    },
  };
}
