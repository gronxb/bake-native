import { close } from './overlay.js';

const handlers = new Set();
const observers = new Set();
let layers = [];
let controller;
let composing = false;
let watcher;

export function requestBack(ime = false) {
  return close(layers, handlers, ime);
}

export function observeBack(fn) {
  observers.add(fn);
  if (handlers.size) fn(true);
  return () => observers.delete(fn);
}

export function webLayers(stack) {
  layers = stack;
  sync();
}

function sync() {
  if (globalThis.__bn || typeof window === 'undefined' || !window.addEventListener) return;
  if (!layers.length && !handlers.size) {
    controller?.abort();
    watcher?.destroy();
    controller = watcher = undefined;
    composing = false;
  } else if (!controller) {
    controller = new AbortController();
    const opts = { capture: true, signal: controller.signal };
    window.addEventListener('compositionstart', () => (composing = true), opts);
    window.addEventListener('compositionend', () => (composing = false), opts);
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape') return;
        if (composing || e.isComposing) {
          e.stopImmediatePropagation(); // leave the default IME cancellation to Chromium
        } else if (requestBack()) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      opts,
    );
    if (window.CloseWatcher) {
      const listen = () => {
        watcher = new window.CloseWatcher();
        let delivered = false;
        watcher.addEventListener('cancel', (e) => {
          delivered = true;
          if (requestBack(composing) && e.cancelable) {
            delivered = false;
            e.preventDefault();
          }
        });
        watcher.addEventListener('close', () => {
          if (!delivered) requestBack(composing);
          if (controller) listen();
        });
      };
      listen();
    }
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
