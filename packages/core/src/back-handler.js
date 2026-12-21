import { close } from './overlay.js';

const handlers = new Set();
const observers = new Set();
const layers = new Map();
let controller;
let app;
let watcher;

function owner(target) {
  for (let el = target; el; el = el.parentElement) {
    if (layers.has(el)) return layers.get(el);
  }
  return app;
}

export function requestBack(ime = false) {
  const root = owner(globalThis.document?.activeElement);
  return close(root?.stack ?? [], handlers, ime || root?.composing);
}

export function observeBack(fn) {
  observers.add(fn);
  if (handlers.size) fn(true);
  return () => observers.delete(fn);
}

function listen(target, signal) {
  const root = { stack: [] };
  const opts = { capture: true, passive: false, signal };
  target.addEventListener(
    'compositionstart',
    (e) => {
      if (owner(e.target) === root) root.composing = true;
    },
    opts,
  );
  target.addEventListener('compositionend', () => (root.composing = false), opts);
  target.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || owner(e.target) !== root) return;
      if (root.composing || e.isComposing) {
        e.stopImmediatePropagation(); // leave the default IME cancellation to Chromium
      } else if (close(root.stack, handlers, false)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    opts,
  );
  return root;
}

export function webLayers(container, stack, signal) {
  if (stack.length) {
    if (!layers.has(container)) layers.set(container, listen(container, signal));
    layers.get(container).stack = stack;
  } else layers.delete(container);
  sync();
}

function sync() {
  if (globalThis.__bn || typeof window === 'undefined' || !window.addEventListener) return;
  if (handlers.size && !controller) {
    controller = new AbortController();
    app = listen(window, controller.signal);
  } else if (!handlers.size && controller) {
    controller.abort();
    controller = app = undefined;
  }
  // CloseWatcher has no event target. Resolve the focused mount for each request.
  if (!layers.size && !handlers.size) {
    watcher?.destroy();
    watcher = undefined;
  } else if (!watcher && window.CloseWatcher) {
    watcher = new window.CloseWatcher();
    let delivered = false;
    watcher.addEventListener('cancel', (e) => {
      delivered = true;
      if (requestBack() && e.cancelable) {
        delivered = false;
        e.preventDefault();
      }
    });
    watcher.addEventListener('close', () => {
      if (!delivered) requestBack();
      watcher = undefined;
      sync();
    });
  }
}

export const BackHandler = {
  addEventListener(name, fn) {
    if (name !== 'hardwareBackPress' || typeof fn !== 'function') return { remove() {} };
    const listener = () => {
      try {
        return fn();
      } catch (err) {
        globalThis.console?.error?.(err);
      }
    };
    handlers.add(listener);
    if (handlers.size === 1) for (const notify of observers) notify(true);
    sync();
    return {
      remove() {
        if (handlers.delete(listener) && !handlers.size) {
          for (const notify of observers) notify(false);
          sync();
        }
      },
    };
  },
  exitApp() {
    if (globalThis.__bnPlatform === 'android') globalThis.__bn?.invokeModule?.('BakeCloseRequest', 'exitApp', []);
  },
};
